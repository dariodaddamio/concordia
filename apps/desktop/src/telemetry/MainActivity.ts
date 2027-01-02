import * as Exit from "effect/Exit";
import * as Tracer from "effect/Tracer";

const SLOT_COUNT = 256;
const NAME_BYTES = 160;
const TEXT_BYTES = NAME_BYTES * 2;
const SLOT_BYTES = 24 + TEXT_BYTES;
const HEADER_BYTES = 8;
const UNUSED = 0;
const OPEN = 1;
const ENDED = 2;
const FAILED = 3;

export interface MainActivity {
  readonly name: string;
  readonly channel?: string;
  readonly startedAt: number;
  /** Absent while the activity is still open. */
  readonly endedAt?: number;
  readonly failed?: boolean;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/**
 * The main process's latest spans in a fixed block of shared memory. Only names, IPC channels and
 * times go in: a span's other attributes can hold paths or what someone wrote.
 */
export function makeMainActivity(buffer: SharedArrayBuffer) {
  const header = new Int32Array(buffer, 0, 2);
  const slots = Array.from({ length: SLOT_COUNT }, (_, index) => {
    const offset = HEADER_BYTES + index * SLOT_BYTES;
    return {
      times: new Float64Array(buffer, offset, 2),
      flags: new Int32Array(buffer, offset + 16, 2),
      texts: [
        new Uint8Array(buffer, offset + 24, NAME_BYTES),
        new Uint8Array(buffer, offset + 24 + NAME_BYTES, NAME_BYTES),
      ] as const,
    };
  });
  let next = 0;
  let sequence = 0;

  const writeText = (target: Uint8Array, text: string) => {
    target.fill(0);
    textEncoder.encodeInto(text, target);
  };
  const readText = (source: Uint8Array) => {
    const end = source.indexOf(0);
    return textDecoder.decode(source.slice(0, end === -1 ? source.length : end));
  };

  const begin = (name: string, startedAt: number) => {
    // An open activity keeps its slot, unless every slot is open.
    for (let tried = 1; tried < SLOT_COUNT; tried++) {
      if (slots[next]!.flags[0] !== OPEN) break;
      next = (next + 1) % SLOT_COUNT;
    }
    const slot = slots[next]!;
    next = (next + 1) % SLOT_COUNT;
    const id = ++sequence | 0;
    slot.flags[0] = OPEN;
    slot.flags[1] = id;
    writeText(slot.texts[0], name);
    slot.texts[1].fill(0);
    slot.times[0] = startedAt;
    const owned = () => slot.flags[1] === id;
    return {
      channel: (channel: string) => {
        if (owned()) writeText(slot.texts[1], channel);
      },
      end: (endedAt: number, failed: boolean) => {
        if (!owned()) return;
        slot.flags[0] = failed ? FAILED : ENDED;
        slot.times[1] = endedAt;
      },
    };
  };

  return {
    begin,
    beat: () => void Atomics.add(header, 0, 1),
    beats: () => Atomics.load(header, 0),
    waitForUser: (waiting: boolean) => void Atomics.add(header, 1, waiting ? 1 : -1),
    isWaitingForUser: () => Atomics.load(header, 1) > 0,
    /** Newest first, in the order they began. */
    read: (): ReadonlyArray<MainActivity> =>
      slots
        .filter(({ flags }) => flags[0] !== UNUSED)
        .toSorted((a, b) => b.flags[1]! - a.flags[1]!)
        .map(({ times, flags, texts }) => {
          const channel = readText(texts[1]);
          return {
            name: readText(texts[0]),
            ...(channel === "" ? {} : { channel }),
            startedAt: times[0]!,
            ...(flags[0] === OPEN ? {} : { endedAt: times[1]!, failed: flags[0] === FAILED }),
          };
        }),
  };
}

/** Shared with the hang watcher's thread, which reads it while the main thread cannot run. */
export const mainActivityBuffer = new SharedArrayBuffer(HEADER_BYTES + SLOT_COUNT * SLOT_BYTES);
export const mainActivity = makeMainActivity(mainActivityBuffer);

/** Names synchronous work that runs outside any span, so a hang inside it is not anonymous. */
export function duringMainActivity<A>(name: string, run: () => A): A {
  // oxlint-disable-next-line effecttsgo/global-date -- Electron callbacks run this outside Effect.
  const activity = mainActivity.begin(name, Date.now());
  let failed = true;
  try {
    const result = run();
    failed = false;
    return result;
  } finally {
    // oxlint-disable-next-line effecttsgo/global-date -- Electron callbacks run this outside Effect.
    activity.end(Date.now(), failed);
  }
}

/** A native dialog stops the main thread until someone answers it, which is not a hang. */
export function whileWaitingForUser<A>(run: () => A): A {
  mainActivity.waitForUser(true);
  try {
    return run();
  } finally {
    mainActivity.waitForUser(false);
  }
}

/** Mirrors every span into the shared memory; the wrapped tracer records them as before. */
export const withMainActivity = (tracer: Tracer.Tracer): Tracer.Tracer =>
  Tracer.make({
    ...tracer,
    span(options) {
      const span = tracer.span(options);
      // An HTTP span is named after its request's path, which can hold an ID.
      const name = options.name.split("/", 1)[0]!.trim();
      const activity = mainActivity.begin(name, Number(options.startTime) / 1_000_000);
      const attribute = span.attribute.bind(span);
      const end = span.end.bind(span);
      span.attribute = (key, value) => {
        if (key === "channel" && typeof value === "string") activity.channel(value);
        attribute(key, value);
      };
      span.end = (endTime, exit) => {
        activity.end(Number(endTime) / 1_000_000, Exit.isFailure(exit));
        end(endTime, exit);
      };
      return span;
    },
  });
