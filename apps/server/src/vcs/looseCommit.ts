// oxlint-disable effecttsgo/node-builtin-import -- Pure helpers; Git names an object by SHA-1 over its bytes and deflates it.
import * as NodeCrypto from "node:crypto";
import * as NodeZlib from "node:zlib";

export interface LooseCommitInput {
  readonly tree: string;
  readonly parents: ReadonlyArray<string>;
  readonly name: string;
  readonly email: string;
  readonly at: Date;
  readonly message: string;
}

const SHA1 = /^[0-9a-f]{40}$/;

/**
 * The object `git commit-tree -m <message>` writes, named and deflated as Git stores it in a file
 * of its own. Null for a repository that names its objects by SHA-256.
 */
export function encodeLooseCommit(input: LooseCommitInput) {
  if (![input.tree, ...input.parents].every((oid) => SHA1.test(oid))) return null;
  const offset = -input.at.getTimezoneOffset();
  const zone = `${offset < 0 ? "-" : "+"}${String(Math.floor(Math.abs(offset) / 60)).padStart(2, "0")}${String(Math.abs(offset) % 60).padStart(2, "0")}`;
  const identity = `${input.name} <${input.email}> ${Math.floor(input.at.getTime() / 1000)} ${zone}`;
  const body = Buffer.from(
    [
      `tree ${input.tree}\n`,
      // Git keeps the first of two equal parents.
      ...[...new Set(input.parents)].map((parent) => `parent ${parent}\n`),
      `author ${identity}\ncommitter ${identity}\n\n`,
      input.message.endsWith("\n") ? input.message : `${input.message}\n`,
    ].join(""),
  );
  const object = Buffer.concat([Buffer.from(`commit ${body.length}\0`), body]);
  return {
    oid: NodeCrypto.createHash("sha1").update(object).digest("hex"),
    contents: NodeZlib.deflateSync(object, { level: 1 }),
  };
}
