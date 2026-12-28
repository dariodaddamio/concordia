import * as NodeModule from "node:module";

import {
  heldAgentPids,
  type ListedProcess,
  programsToKeep,
  type VisibleWindow,
} from "./startedPrograms.ts";

// A single-executable server resolves packages on disk only through `require`.
const requireForFfi = NodeModule.createRequire(import.meta.url);

const KERNEL32 = "concordia-kernel32";
const USER32 = "concordia-job-user32";
// AssignProcessToJobObject needs both rights; GetProcessTimes needs the third.
const PROCESS_TERMINATE = 0x0001;
const PROCESS_SET_QUOTA = 0x0100;
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const TH32CS_SNAPPROCESS = 0x2;
// PROCESSENTRY32W on 64-bit Windows: th32ProcessID at 8, th32ParentProcessID at 32, szExeFile at 44.
const PROCESS_ENTRY_SIZE = 568;
const EXE_FILE_OFFSET = 44;
// JOBOBJECT_EXTENDED_LIMIT_INFORMATION on 64-bit Windows: LimitFlags at 16.
const JOB_EXTENDED_LIMITS = 9;
const JOB_EXTENDED_LIMITS_SIZE = 144;
const JOB_LIMIT_FLAGS_OFFSET = 16;
const JOB_LIMIT_KILL_ON_CLOSE = 0x2000;
const MAX_SCANNED_HANDLE = 0x40000;

let ffi: typeof import("ffi-rs") | undefined;

const loadFfi = () => {
  if (ffi === undefined) {
    const loaded = requireForFfi("ffi-rs") as typeof import("ffi-rs");
    loaded.open({ library: KERNEL32, path: "kernel32.dll" });
    loaded.open({ library: USER32, path: "user32.dll" });
    ffi = loaded;
  }
  return ffi;
};

const call = (funcName: string, params: ReadonlyArray<bigint | number>, returnsHandle: boolean) => {
  const { DataType, load } = loadFfi();
  return load({
    library: KERNEL32,
    funcName,
    retType: returnsHandle ? DataType.BigInt : DataType.I32,
    paramsType: params.map((value) => (typeof value === "bigint" ? DataType.BigInt : DataType.U32)),
    paramsValue: [...params],
  }) as bigint | number;
};

/** Calls `funcName(handle, ...outs)` with each buffer as an out-parameter; returns what it wrote. */
const callWithBuffers = (funcName: string, handle: bigint, buffers: ReadonlyArray<Buffer>) => {
  const { DataType, arrayConstructor, createPointer, load, restorePointer, unwrapPointer } =
    loadFfi();
  const types = buffers.map((buffer) =>
    arrayConstructor({ type: DataType.U8Array, length: buffer.length }),
  );
  const pointers = createPointer({ paramsType: types, paramsValue: [...buffers] });
  const ok =
    load({
      library: KERNEL32,
      funcName,
      retType: DataType.I32,
      paramsType: [DataType.BigInt, ...buffers.map(() => DataType.External)],
      paramsValue: [handle, ...unwrapPointer(pointers)],
    }) !== 0;
  if (!ok) return undefined;
  const written = restorePointer({
    retType: types,
    paramsValue: pointers,
  }) as unknown as number[][];
  return written.map((bytes) => Buffer.from(bytes));
};

const openProcess = (pid: number) =>
  call(
    "OpenProcess",
    [PROCESS_SET_QUOTA | PROCESS_TERMINATE | PROCESS_QUERY_LIMITED_INFORMATION, 0, pid],
    true,
  ) as bigint;

/** Creation time as a FILETIME count; GetProcessTimes also writes exit, kernel and user times. */
const creationTime = (process: bigint) =>
  callWithBuffers(
    "GetProcessTimes",
    process,
    [0, 1, 2, 3].map(() => Buffer.alloc(8)),
  )?.[0]?.readBigUInt64LE(0);

const wideString = (buffer: Buffer, start = 0) => {
  let end = start;
  while (end + 1 < buffer.length && buffer.readUInt16LE(end) !== 0) end += 2;
  return buffer.toString("utf16le", start, end);
};

const listProcesses = () => {
  const processes: Array<ListedProcess> = [];
  const snapshot = call("CreateToolhelp32Snapshot", [TH32CS_SNAPPROCESS, 0], true) as bigint;
  if (snapshot === 0n || snapshot === -1n || snapshot === 0xffffffffffffffffn) return processes;
  try {
    let next = "Process32FirstW";
    for (;;) {
      const entry = Buffer.alloc(PROCESS_ENTRY_SIZE);
      entry.writeUInt32LE(PROCESS_ENTRY_SIZE, 0);
      const read = callWithBuffers(next, snapshot, [entry])?.[0];
      if (read === undefined) return processes;
      processes.push({
        pid: read.readUInt32LE(8),
        ppid: read.readUInt32LE(32),
        name: wideString(read, EXE_FILE_OFFSET),
      });
      next = "Process32NextW";
    }
  } finally {
    call("CloseHandle", [snapshot], false);
  }
};

const assign = (job: bigint, process: bigint) =>
  call("AssignProcessToJobObject", [job, process], false) !== 0;

// JobObjectBasicProcessIdList has two DWORD counts followed by pointer-sized process IDs.
const jobPids = (job: bigint) => {
  const { DataType, load } = loadFfi();
  let capacity = 64;
  while (capacity <= 65536) {
    const buffer = Buffer.alloc(8 + capacity * 8);
    const ok = load({
      library: KERNEL32,
      funcName: "QueryInformationJobObject",
      retType: DataType.I32,
      paramsType: [DataType.BigInt, DataType.U32, DataType.U8Array, DataType.U32, DataType.BigInt],
      paramsValue: [job, 3, buffer, buffer.length, 0n],
    });
    const assigned = buffer.readUInt32LE(0);
    const count = buffer.readUInt32LE(4);
    if (assigned > capacity) {
      capacity = assigned;
      continue;
    }
    if (ok === 0 || count > capacity) break;
    return Array.from({ length: count }, (_, i) => Number(buffer.readBigUInt64LE(8 + i * 8)));
  }
  return [];
};

/**
 * A launcher such as cmd.exe for a `.cmd` shim can start the real agent before it joins the job,
 * so its descendants that already run join too. Only processes created after the root count: a
 * process whose parent died keeps that parent's pid, which Windows reuses.
 */
const assignDescendants = (job: bigint, rootPid: number, rootCreated: bigint) => {
  const processes = listProcesses();
  const held = new Set([rootPid]);
  const seen = new Set([rootPid]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const { pid, ppid } of processes) {
      if (seen.has(pid) || !held.has(ppid)) continue;
      seen.add(pid);
      const child = openProcess(pid);
      if (child === 0n) continue;
      const created = creationTime(child);
      if (created !== undefined && created >= rootCreated && assign(job, child)) {
        held.add(pid);
        grew = true;
      }
      call("CloseHandle", [child], false);
    }
  }
};

const isInJob = (process: bigint, job: bigint) => {
  const { DataType, load } = loadFfi();
  const result = Buffer.alloc(4);
  const ok = load({
    library: KERNEL32,
    funcName: "IsProcessInJob",
    retType: DataType.I32,
    paramsType: [DataType.BigInt, DataType.BigInt, DataType.U8Array],
    paramsValue: [process, job, result],
  });
  return ok !== 0 && result.readUInt32LE(0) !== 0;
};

const visibleWindows = (): ReadonlyArray<VisibleWindow> => {
  const { DataType, load } = loadFfi();
  const windows = new Map<bigint, VisibleWindow>();
  const nextWindow = (after: bigint) =>
    load({
      library: USER32,
      funcName: "FindWindowExW",
      retType: DataType.BigInt,
      paramsType: [DataType.BigInt, DataType.BigInt, DataType.BigInt, DataType.BigInt],
      paramsValue: [0n, after, 0n, 0n],
    }) as bigint;
  const ask = (funcName: string, window: bigint) =>
    load({
      library: USER32,
      funcName,
      retType: DataType.I32,
      paramsType: [DataType.BigInt],
      paramsValue: [window],
    }) as number;
  // The walk stops early when the window it stands on closes, so it then starts over. It can also
  // run in circles while windows change their order, so it has a limit.
  for (let attempt = 0; attempt < 5; attempt++) {
    let last = 0n;
    let steps = 0;
    for (let window = nextWindow(0n); window !== 0n; window = nextWindow(window)) {
      if (++steps > 20_000) break;
      last = window;
      if (windows.has(window) || ask("IsWindowVisible", window) === 0) continue;
      const pid = Buffer.alloc(4);
      load({
        library: USER32,
        funcName: "GetWindowThreadProcessId",
        retType: DataType.U32,
        paramsType: [DataType.BigInt, DataType.U8Array],
        paramsValue: [window, pid],
      });
      const className = Buffer.alloc(512);
      load({
        library: USER32,
        funcName: "GetClassNameW",
        retType: DataType.I32,
        paramsType: [DataType.BigInt, DataType.U8Array, DataType.I32],
        paramsValue: [window, className, className.length / 2],
      });
      windows.set(window, { pid: pid.readUInt32LE(0), className: wideString(className) });
    }
    if (last === 0n || ask("IsWindow", last) !== 0) break;
  }
  return [...windows.values()];
};

const withProcess = <A>(pid: number, use: (process: bigint) => A): A | undefined => {
  const process = openProcess(pid);
  if (process === 0n) return undefined;
  try {
    return use(process);
  } finally {
    call("CloseHandle", [process], false);
  }
};

/** Programs that outlived their agent, until `releaseStartedPrograms`. */
const startedPrograms = new Set<number>();

/**
 * Ends the agent and its helpers and leaves the programs it started in their own window. A process
 * can start another one while it is being stopped, so this looks again until only programs remain.
 */
const endHelpers = (job: bigint, agentPid: number) => {
  let kept: ReadonlySet<number> = new Set();
  for (let pass = 0; pass < 5; pass++) {
    const held = new Set(jobPids(job));
    const processes = listProcesses().map((process) =>
      held.has(process.pid)
        ? { ...process, startedAt: withProcess(process.pid, creationTime) }
        : process,
    );
    kept = programsToKeep({
      agentPid,
      held,
      processes,
      windows: visibleWindows(),
      alreadyKept: kept,
    });
    if (kept.size === 0) {
      call("TerminateJobObject", [job, 1], false);
      return;
    }
    const helpers = [...held].filter((pid) => !kept.has(pid));
    if (helpers.length === 0) break;
    for (const pid of helpers) {
      withProcess(pid, (process) => {
        // The pid may belong to another program by now.
        if (isInJob(process, job)) call("TerminateProcess", [process, 1], false);
      });
    }
  }
  for (const pid of kept) startedPrograms.add(pid);
};

/**
 * Lets started programs outlive this server. Node puts every process it starts in one job that
 * Windows ends with the server, and what an agent starts joins that job too. Node offers no way to
 * reach the job, so this finds its handle by what it holds. Call it once every agent has ended:
 * from then on a crash of this server no longer ends its remaining children.
 */
export function releaseStartedPrograms(): void {
  if (startedPrograms.size === 0) return;
  try {
    const { DataType, load } = loadFfi();
    const limits = Buffer.alloc(JOB_EXTENDED_LIMITS_SIZE);
    for (let handle = 4; handle < MAX_SCANNED_HANDLE; handle += 4) {
      const job = BigInt(handle);
      const isJob = load({
        library: KERNEL32,
        funcName: "QueryInformationJobObject",
        retType: DataType.I32,
        paramsType: [
          DataType.BigInt,
          DataType.U32,
          DataType.U8Array,
          DataType.U32,
          DataType.BigInt,
        ],
        paramsValue: [job, JOB_EXTENDED_LIMITS, limits, limits.length, 0n],
      });
      const flags = limits.readUInt32LE(JOB_LIMIT_FLAGS_OFFSET);
      if (isJob === 0 || (flags & JOB_LIMIT_KILL_ON_CLOSE) === 0) continue;
      if (![...startedPrograms].some((pid) => withProcess(pid, (held) => isInJob(held, job)))) {
        continue;
      }
      limits.writeUInt32LE(flags & ~JOB_LIMIT_KILL_ON_CLOSE, JOB_LIMIT_FLAGS_OFFSET);
      load({
        library: KERNEL32,
        funcName: "SetInformationJobObject",
        retType: DataType.I32,
        paramsType: [DataType.BigInt, DataType.U32, DataType.U8Array, DataType.U32],
        paramsValue: [job, JOB_EXTENDED_LIMITS, limits, limits.length],
      });
    }
  } catch {}
}

/**
 * Puts a running process and what it has started so far in a new job object. What they start
 * later joins the job and stays in it after its launching shell exits, so stopping the job also
 * reaches background work no tree kill finds. Undefined when the process could not be put in a job.
 */
export interface WindowsKillJob {
  /** Ends the agent and its helpers. Programs it started in their own window keep running. */
  readonly stop: () => void;
  /** Processes in the job now, or none once it has been stopped. */
  readonly pids: () => ReadonlyArray<number>;
}

export function windowsKillJob(pid: number): WindowsKillJob | undefined {
  try {
    const job = call("CreateJobObjectW", [0n, 0n], true) as bigint;
    if (job === 0n) return undefined;
    const target = openProcess(pid);
    const assigned = target !== 0n && assign(job, target);
    const created = assigned ? creationTime(target) : undefined;
    if (target !== 0n) call("CloseHandle", [target], false);
    if (!assigned) {
      call("CloseHandle", [job], false);
      return undefined;
    }
    if (created !== undefined) {
      try {
        assignDescendants(job, pid, created);
      } catch {}
    }
    let ended = false;
    heldAgentPids.add(pid);
    const stop = () => {
      if (ended) return;
      ended = true;
      heldAgentPids.delete(pid);
      try {
        endHelpers(job, pid);
      } catch {
        // Without a reliable list nothing can be spared, and an agent must never stay behind.
        try {
          call("TerminateJobObject", [job, 1], false);
        } catch {}
      }
      try {
        call("CloseHandle", [job], false);
      } catch {}
    };
    return { stop, pids: () => (ended ? [] : jobPids(job)) };
  } catch {
    return undefined;
  }
}
