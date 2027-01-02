import * as NodeOS from "node:os";

// libuv has no name for EDQUOT, so Node reports it as code "UNKNOWN" with the raw errno.
const EDQUOT_ERRNO = NodeOS.constants.errno.EDQUOT;

// Redirected console output can fail when its log volume is full.
export function handleStdioError(error: unknown): void {
  if (typeof error === "object" && error !== null) {
    if ("code" in error && (error.code === "EPIPE" || error.code === "ENOSPC")) return;
    if (EDQUOT_ERRNO !== undefined && "errno" in error && error.errno === -EDQUOT_ERRNO) return;
  }
  throw error;
}

const MAX_QUEUED_STDIO_BYTES = 1024 * 1024;

/**
 * Node makes a console pipe's writes synchronous on Windows, so the whole main process would stop
 * for as long as whatever reads that pipe does. Output waits in memory instead, and is dropped once
 * too much of it does, or when the app exits first; the log files still have it.
 */
export function keepStdioFromBlocking(stream: NodeJS.WriteStream): void {
  const pipe = stream as unknown as {
    _handle?: { readonly setBlocking?: (blocking: boolean) => number } | null;
    _write?: unknown;
  };
  if (stream.isTTY || !Object.hasOwn(stream, "_write")) return;
  if (pipe._handle?.setBlocking?.(false) !== 0) return;
  // The stream's own property is the synchronous writer; the prototype's goes through libuv.
  delete pipe._write;
  const write = stream.write.bind(stream) as (...args: ReadonlyArray<unknown>) => boolean;
  stream.write = ((...args: ReadonlyArray<unknown>) => {
    if (stream.writableLength <= MAX_QUEUED_STDIO_BYTES) return write(...args);
    const done = args.at(-1);
    if (typeof done === "function") queueMicrotask(() => done());
    return false;
  }) as typeof stream.write;
}
