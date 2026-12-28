// Preloaded into a measured server with --import: logs every process it starts. Works the same on
// Linux and Windows and costs microseconds beside a process start.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeWorkerThreads from "node:worker_threads";

const file = process.env.COMPARE_SPAWN_LOG;
if (file) {
  // Kept from before anything replaces the clock.
  const now = performance.now.bind(performance);
  const { timeOrigin } = performance;
  const note = (command, given) => {
    // On Linux both apps start a command as `env -C <folder> -- <command>`.
    const list = (given ?? []).map(String);
    const wrapped = NodePath.basename(String(command)) === "env" ? list.indexOf("--") : -1;
    const [name, args] =
      wrapped < 0 ? [String(command), list] : [list[wrapped + 1], list.slice(wrapped + 2)];
    NodeFS.appendFileSync(
      file,
      `${JSON.stringify({
        at: timeOrigin + now(),
        command: NodePath.basename(name),
        args: args.slice(0, 8).map((arg) => arg.slice(0, 200)),
      })}\n`,
    );
  };
  const { ChildProcess } = NodeChildProcess;
  const spawn = ChildProcess.prototype.spawn;
  ChildProcess.prototype.spawn = function (options) {
    note(options.file, options.args?.slice(1));
    // The helper process that starts the apps' commands is `node --input-type=module -e <source>`
    // and gets no NODE_OPTIONS, so the counter goes in as an argument.
    const at = options.args?.indexOf("--input-type=module") ?? -1;
    if (at > 0) options.args.splice(at, 0, `--import=${import.meta.url}`);
    return spawn.call(this, options);
  };
  for (const name of ["spawnSync", "execFileSync", "execSync"]) {
    const original = NodeChildProcess.default[name];
    NodeChildProcess.default[name] = function (command, ...rest) {
      note(command, Array.isArray(rest[0]) ? rest[0] : []);
      return original.call(this, command, ...rest);
    };
  }
  NodeModule.syncBuiltinESMExports();
}

// One byte per trip to a database thread, to a pipe: a log file would count as the server's writing.
if (process.env.COMPARE_TRIP_FD && NodeWorkerThreads.isMainThread) {
  const pipe = Number(process.env.COMPARE_TRIP_FD);
  // Not passed on: the programs the server starts have no such pipe.
  delete process.env.COMPARE_TRIP_FD;
  const { postMessage } = NodeWorkerThreads.Worker.prototype;
  NodeWorkerThreads.Worker.prototype.postMessage = function (message, ...rest) {
    if (message?.sql !== undefined || message?.batch !== undefined) NodeFS.writeSync(pipe, ".");
    return postMessage.call(this, message, ...rest);
  };
}
