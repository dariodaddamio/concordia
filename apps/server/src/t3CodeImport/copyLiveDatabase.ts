// oxlint-disable effecttsgo/node-builtin-import -- the copy needs one open handle per file and exact stat values, which Effect's FileSystem does not give.
import * as NodeFSP from "node:fs/promises";

const CHUNK_BYTES = 4 * 1024 * 1024;
const WAL_HEADER_BYTES = 32;

const hasCode = (cause: unknown, code: string) =>
  (cause as { code?: unknown } | null)?.code === code;

async function openForRead(path: string) {
  try {
    return await NodeFSP.open(path, "r");
  } catch (cause) {
    if (hasCode(cause, "ENOENT")) return undefined;
    throw cause;
  }
}

/** Null when there is no WAL, or one that holds nothing. */
async function readWalHeader(path: string): Promise<string | null> {
  const file = await openForRead(path);
  if (file === undefined) return null;
  try {
    const header = Buffer.alloc(WAL_HEADER_BYTES);
    const { bytesRead } = await file.read(header, 0, WAL_HEADER_BYTES, 0);
    return bytesRead < WAL_HEADER_BYTES ? null : header.toString("hex");
  } finally {
    await file.close();
  }
}

async function copyFile(
  source: string,
  destination: string,
  onBytes: (bytes: number) => void,
  signal: AbortSignal,
): Promise<boolean> {
  const from = await openForRead(source);
  if (from === undefined) return false;
  try {
    const to = await NodeFSP.open(destination, "w", 0o600);
    try {
      const chunk = Buffer.allocUnsafe(CHUNK_BYTES);
      let bytes = 0;
      for (;;) {
        signal.throwIfAborted();
        const { bytesRead } = await from.read(chunk, 0, CHUNK_BYTES, bytes);
        if (bytesRead === 0) break;
        let written = 0;
        while (written < bytesRead) {
          const part = await to.write(chunk, written, bytesRead - written, bytes + written);
          written += part.bytesWritten;
        }
        bytes += bytesRead;
        onBytes(bytes);
      }
      return true;
    } finally {
      await to.close();
    }
  } finally {
    await from.close();
  }
}

async function sameContents(source: string, copy: string, signal: AbortSignal) {
  const left = await openForRead(source);
  if (left === undefined) return false;
  try {
    const right = await NodeFSP.open(copy, "r");
    try {
      const a = Buffer.allocUnsafe(CHUNK_BYTES);
      const b = Buffer.allocUnsafe(CHUNK_BYTES);
      for (let position = 0; ;) {
        signal.throwIfAborted();
        const [one, two] = await Promise.all([
          left.read(a, 0, CHUNK_BYTES, position),
          right.read(b, 0, CHUNK_BYTES, position),
        ]);
        if (one.bytesRead !== two.bytesRead) return false;
        if (one.bytesRead === 0) return true;
        if (!a.subarray(0, one.bytesRead).equals(b.subarray(0, two.bytesRead))) return false;
        position += one.bytesRead;
      }
    } finally {
      await right.close();
    }
  } finally {
    await left.close();
  }
}

/**
 * Copies a WAL-mode SQLite database another process may be writing, as one consistent state. False
 * means it changed in a way that spoils this copy, so try again. Why reading plain bytes is safe
 * here, and opening the source with SQLite is not: docs/internals/01_architecture.md.
 */
export async function tryCopyLiveDatabase(input: {
  readonly source: string;
  readonly destination: string;
  readonly onBytes?: (bytes: number) => void;
  readonly signal: AbortSignal;
  /** Test hook: runs between copying the main file and its WAL. */
  readonly betweenFiles?: () => void;
}): Promise<boolean> {
  const { source, destination, signal } = input;
  const onBytes = input.onBytes ?? (() => undefined);
  try {
    const before = await readWalHeader(`${source}-wal`);
    if (!(await copyFile(source, destination, onBytes, signal))) {
      throw new Error("The database is gone.");
    }
    input.betweenFiles?.();
    await NodeFSP.rm(`${destination}-wal`, { force: true });
    if (before !== null) {
      await copyFile(`${source}-wal`, `${destination}-wal`, () => undefined, signal);
      return (await readWalHeader(`${source}-wal`)) === before;
    }
    if (!(await sameContents(source, destination, signal))) return false;
    // A rollback journal means a write outside WAL mode is under way.
    const journal = await openForRead(`${source}-journal`);
    await journal?.close();
    return journal === undefined && (await readWalHeader(`${source}-wal`)) === null;
  } catch (cause) {
    // Windows enforces a byte range another process has locked, and reports it as EBUSY.
    if (hasCode(cause, "EBUSY")) return false;
    throw cause;
  }
}
