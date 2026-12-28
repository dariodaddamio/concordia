// Loaded into the server of the scenarios with `--import`: writes down every host outside this
// computer that it connects to, and the Node programs it starts, such as npm. That is before the host is reached, so it also counts without a network.
// oxlint-disable effecttsgo/node-builtin-import -- It has to run before anything of the server loads.
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";

const log = process.env.CONCORDIA_SCENARIO_OUTGOING_LOG;

const own = new Set(
  Object.values(NodeOS.networkInterfaces()).flatMap((entries) =>
    (entries ?? []).map(({ address }) => address),
  ),
);
const isThisComputer = (host: string) =>
  own.has(host) ||
  /^(?:localhost|.*\.localhost|127\.[\d.]+|::1|::ffff:127\.[\d.]+|0\.0\.0\.0|::)$/i.test(host);

if (log) {
  const connect = NodeNet.Socket.prototype.connect;
  NodeNet.Socket.prototype.connect = function (this: NodeNet.Socket, ...args: Array<unknown>) {
    // Node's own callers hand over their arguments as one list.
    const [first, second] = Array.isArray(args[0]) ? (args[0] as Array<unknown>) : args;
    const host =
      typeof first === "object" && first !== null
        ? (first as { readonly host?: unknown }).host
        : second;
    if (typeof host === "string" && !isThisComputer(host)) NodeFS.appendFileSync(log, `${host}\n`);
    return Reflect.apply(connect, this, args);
  } as typeof connect;
  NodeFS.appendFileSync(log, "");
}
