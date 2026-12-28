// Makes a program's clock and timers run FAST_CLOCK_SPEED times as fast, so an hour of background
// timers passes in a minute. Programs it starts keep their real speed, so beside the timers they look
// as slow as on an overloaded computer. The window gets the same function, see hour.ts.
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeTimers from "node:timers";
import * as NodeTimersPromises from "node:timers/promises";

/** Runs in the server and, as text, in the page, so it may name nothing outside itself. */
export function speedUp(from, speed, timersToo = true) {
  const RealDate = Date;
  const { performance } = globalThis;
  const origin = performance.timeOrigin;
  const now = performance.now.bind(performance);
  const fastOrigin = from + (origin - from) * speed;
  Object.defineProperty(performance, "timeOrigin", { value: fastOrigin, configurable: true });
  Object.defineProperty(performance, "now", {
    value: () => now() * speed,
    configurable: true,
    writable: true,
  });
  const fastNow = () => Math.floor(fastOrigin + now() * speed);
  globalThis.Date = new Proxy(RealDate, {
    construct: (target, args, newTarget) =>
      Reflect.construct(target, args.length === 0 ? [fastNow()] : args, newTarget),
    apply: () => new RealDate(fastNow()).toString(),
    get: (target, key, receiver) =>
      key === "now" ? fastNow : Reflect.get(target, key, receiver === target ? target : receiver),
  });
  for (const name of timersToo ? ["setTimeout", "setInterval"] : []) {
    const real = globalThis[name];
    const fast = (run, ms, ...rest) => real(run, ms > 1 ? ms / speed : ms, ...rest);
    // `util.promisify(setTimeout)` finds its promise form on the function.
    for (const key of Object.getOwnPropertySymbols(real))
      Object.defineProperty(fast, key, Object.getOwnPropertyDescriptor(real, key));
    globalThis[name] = fast;
  }
}

const speed = Number(process.env.FAST_CLOCK_SPEED ?? 0);
if (speed > 0) {
  // The command line gives the server moments to answer that a fast timer would cut too short.
  const timersToo = process.env.FAST_CLOCK_REAL_TIMERS !== "1";
  speedUp(Number(process.env.FAST_CLOCK_FROM), speed, timersToo);
  if (timersToo) {
    const timers = NodeTimers.default;
    timers.setTimeout = globalThis.setTimeout;
    timers.setInterval = globalThis.setInterval;
    const { setTimeout: sleep } = NodeTimersPromises.default;
    NodeTimersPromises.default.setTimeout = (ms, ...rest) => sleep(ms / speed, ...rest);
  }
}

// What Linux says while programs wait for a processor most of the time.
if (process.env.FAST_CLOCK_PRESSURE === "1") {
  const line = (kind, share) => `${kind} avg10=${share} avg60=${share} avg300=${share} total=1\n`;
  const pressure = /^\/proc\/pressure\/(cpu|memory|io)$|\/(cpu|memory|io)\.pressure$/;
  const faked = (file) => {
    const match = pressure.exec(String(file));
    if (!match) return undefined;
    const busy = (match[1] ?? match[2]) === "cpu";
    return line("some", busy ? "80.00" : "0.00") + line("full", "0.00");
  };
  // No idle processor time, whatever this computer does.
  const stat = () => {
    const ticks = Math.floor(performance.now() / 10);
    return Array.from({ length: 64 }, (_, cpu) => `cpu${cpu} ${ticks} 0 0 0 0 0 0 0 0 0`).join(
      "\n",
    );
  };
  const answer = (file) => (String(file) === "/proc/stat" ? stat() : faked(file));
  const { readFile } = NodeFS.default;
  NodeFS.default.readFile = function (file, options, done) {
    const text = answer(file);
    if (text === undefined) return readFile.call(this, file, options, done);
    const callback = done ?? options;
    const encoding = typeof options === "string" ? options : options?.encoding;
    queueMicrotask(() => callback(null, encoding ? text : Buffer.from(text)));
  };
  const promised = NodeFS.default.promises.readFile;
  NodeFS.default.promises.readFile = async function (file, options) {
    const text = answer(file);
    if (text === undefined) return promised.call(this, file, options);
    return (typeof options === "string" ? options : options?.encoding) ? text : Buffer.from(text);
  };
}
NodeModule.syncBuiltinESMExports();
