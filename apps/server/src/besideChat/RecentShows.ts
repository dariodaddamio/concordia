import type { BesideChatShow, ThreadId } from "@concordia/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

const MAX_SHOWS = 500;

/**
 * What threads showed since the server started. An agent asks about a show right after making it,
 * before the provider reported the call's result, so the thread's items cannot name it yet.
 */
export class RecentShows extends Context.Service<
  RecentShows,
  {
    readonly record: (threadId: ThreadId, show: BesideChatShow) => Effect.Effect<void>;
    readonly find: (threadId: ThreadId, id: string) => Effect.Effect<BesideChatShow | undefined>;
  }
>()("concordia/besideChat/RecentShows") {}

const make = Effect.gen(function* () {
  const shows = yield* Ref.make<ReadonlyMap<string, BesideChatShow>>(new Map());
  const keyOf = (threadId: ThreadId, id: string) => `${threadId}\0${id}`;
  return RecentShows.of({
    record: Effect.fn("RecentShows.record")((threadId, show) =>
      Ref.update(shows, (current) => {
        const key = keyOf(threadId, show.id);
        const kept = [...current].filter(([other]) => other !== key).slice(1 - MAX_SHOWS);
        return new Map([...kept, [key, show]]);
      }),
    ),
    find: Effect.fn("RecentShows.find")((threadId, id) =>
      Effect.map(Ref.get(shows), (current) => current.get(keyOf(threadId, id))),
    ),
  });
});

export const layer = Layer.effect(RecentShows, make);
