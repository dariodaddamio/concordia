// oxlint-disable effecttsgo/node-builtin-import -- streams files to Git from a plain proxy on loopback.
// The remotes of the `cloud-start` state. Git asks for them at github.com through this proxy,
// which serves the bare repositories in a folder and reaches nothing else.
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";

import * as Effect from "effect/Effect";
import * as Path from "effect/Path";

export const serveRemotes = Effect.fn("uiRemotes.serve")(function* (folder: string) {
  const path = yield* Path.Path;
  const server = NodeHttp.createServer((request, response) => {
    const file = path.join(folder, new URL(request.url ?? "/", "http://github.com").pathname);
    const stream = NodeFS.createReadStream(file);
    stream.once("error", () => response.writeHead(404).end());
    stream.once("open", () => stream.pipe(response));
  });
  return yield* Effect.acquireRelease(
    Effect.callback<string>((resume) => {
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        const port = typeof address === "object" && address !== null ? address.port : 0;
        resume(Effect.succeed(`http://127.0.0.1:${port}`));
      });
    }),
    () => Effect.sync(() => server.close()),
  );
});
