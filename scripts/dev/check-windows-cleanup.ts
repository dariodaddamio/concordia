// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-timers, effecttsgo/global-console, concordia/no-global-process-runtime -- a standalone check that plays the server, the agent and its programs as plain processes.
// Proves on Windows which programs outlive a chat, in under a minute; exits 1 when a case fails.
// Run `node scripts/dev/check-windows-cleanup.ts`; `--record` also prints the chat's process list
// for a new case in `startedPrograms.test.ts`. Its programs end by themselves, so it never touches
// one it did not start.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeURL from "node:url";

import { spareStartedPrograms } from "../../apps/server/src/process/startedPrograms.ts";
import {
  releaseStartedPrograms,
  windowsKillJob,
} from "../../apps/server/src/process/windowsJob.ts";

const CASES = {
  window: ["program in its own window (start)", "stays"],
  build: ["dev build in its own window (start cmd /c ...)", "stays"],
  startProcess: ["program in its own window (Start-Process)", "stays"],
  app: ["app with a window but no console", "stays"],
  explorer: ["program opened through explorer", "stays"],
  wmi: ["program started through WMI", "stays"],
  child: ["plain child, such as an MCP server", "goes"],
  job: ["background job whose shell has exited (start /b)", "goes"],
  hidden: ["dev server in a hidden window (Start-Process -WindowStyle Hidden)", "goes"],
  detached: ["detached process without a window (DETACHED_PROCESS)", "goes"],
  breakaway: ["process that asks to leave the job (CREATE_BREAKAWAY_FROM_JOB)", "goes"],
  browser: ["headless browser", "goes"],
} as const satisfies Record<string, readonly [string, "stays" | "goes"]>;
type Case = keyof typeof CASES;
const CASE_NAMES = Object.keys(CASES) as Array<Case>;

const START_LIMIT_MS = 40_000;
const PROGRAM_LIFETIME_MS = 110_000;
const script = NodeURL.fileURLToPath(import.meta.url);
const [role = "", dir = "", name = ""] = process.argv.slice(2);

const pidFile = (program: string) => NodePath.join(dir, `${program}.pid`);
const doneFile = (folder: string) => NodePath.join(folder, "done");

const browserPath = () =>
  [process.env["ProgramFiles(x86)"], process.env.ProgramFiles, process.env.LOCALAPPDATA]
    .flatMap((root) =>
      root === undefined
        ? []
        : [
            NodePath.join(root, "Microsoft/Edge/Application/msedge.exe"),
            NodePath.join(root, "Google/Chrome/Application/chrome.exe"),
          ],
    )
    .find((path) => NodeFS.existsSync(path));

const isRunning = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** One started program: says it runs, then waits for the end of the check. */
const program = () => {
  NodeFS.writeFileSync(pidFile(name), String(process.pid));
  const timer = setInterval(() => {
    if (NodeFS.existsSync(doneFile(dir)) || !NodeFS.existsSync(dir)) process.exit(0);
  }, 200);
  setTimeout(() => {
    clearInterval(timer);
    process.exit(0);
  }, PROGRAM_LIFETIME_MS);
};

const agent = () => {
  const node = process.execPath;
  const command = (program: Case) => `"${node}" "${script}" program "${dir}" ${program}`;
  const cmd = (line: string) =>
    NodeChildProcess.spawn("cmd.exe", ["/d", "/s", "/c", `"${line}"`], {
      stdio: "ignore",
      windowsHide: true,
      windowsVerbatimArguments: true,
    });
  const powershell = (source: string) =>
    NodeChildProcess.spawn(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded(source)],
      { stdio: "ignore", windowsHide: true },
    );
  const encoded = (source: string) => Buffer.from(source, "utf16le").toString("base64");
  const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
  const startProcess = (program: Case, style: string) =>
    `Start-Process -FilePath ${quote(node)} -WindowStyle ${style} -ArgumentList ${quote(`"${script}" program "${dir}" ${program}`)}`;

  cmd(`start "concordia-check" /min ${command("window")}`);
  cmd(`start "concordia-check" /min cmd.exe /d /s /c "${command("build")}"`);
  powershell(startProcess("startProcess", "Minimized"));
  // Through a shell, as an agent does it: Windows ends a Node agent's direct children with it.
  const form = encoded(`Add-Type -AssemblyName System.Windows.Forms
$form = New-Object System.Windows.Forms.Form
$form.Text = 'concordia-check'
$form.WindowState = 'Minimized'
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 200
$until = (Get-Date).AddMilliseconds(${PROGRAM_LIFETIME_MS})
$timer.Add_Tick({ if ((Test-Path ${quote(doneFile(dir))}) -or (Get-Date) -gt $until) { $form.Close() } })
$form.Add_Shown({ Set-Content -Path ${quote(pidFile("app"))} -Value $PID -NoNewline -Encoding ascii })
$timer.Start()
[void]$form.ShowDialog()`);
  cmd(`start /b "" powershell.exe -NoProfile -ExecutionPolicy Bypass -EncodedCommand ${form}`);
  const opened = NodePath.join(dir, "explorer.cmd");
  NodeFS.writeFileSync(opened, `@${command("explorer")}\r\n`);
  NodeChildProcess.spawn("explorer.exe", [opened], { stdio: "ignore" });
  powershell(
    `Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = ${quote(command("wmi"))} }`,
  );

  NodeChildProcess.spawn(node, [script, "program", dir, "child"], {
    stdio: "pipe",
    windowsHide: true,
  });
  cmd(`start /b "" ${command("job")}`);
  powershell(startProcess("hidden", "Hidden"));
  NodeChildProcess.spawn(node, [script, "program", dir, "detached"], {
    detached: true,
    stdio: "ignore",
  }).unref();
  // 0x01000000 asks to leave the job, 0x08000000 gives it a console without a window.
  powershell(`Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class Breakaway {
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CreateProcessW(string app, StringBuilder line, IntPtr a, IntPtr b, bool inherit, uint flags, IntPtr env, string dir, byte[] startup, byte[] info);
  public static int Run(string line) {
    var startup = new byte[104];
    startup[0] = 104;
    return CreateProcessW(null, new StringBuilder(line), IntPtr.Zero, IntPtr.Zero, false, 0x09000000, IntPtr.Zero, null, startup, new byte[24]) ? 0 : Marshal.GetLastWin32Error();
  }
}
'@
$code = [Breakaway]::Run(${quote(command("breakaway"))})
if ($code -ne 0) { Set-Content -Path ${quote(pidFile("breakaway"))} -Value "refused $code" -NoNewline -Encoding ascii }`);
  const browser = browserPath();
  if (browser !== undefined) {
    const child = NodeChildProcess.spawn(
      browser,
      [
        "--headless=new",
        "--no-first-run",
        "--remote-debugging-port=0",
        `--user-data-dir=${NodePath.join(dir, "browser")}`,
        "about:blank",
      ],
      { detached: true, stdio: "ignore" },
    );
    child.once("spawn", () => NodeFS.writeFileSync(pidFile("browser"), String(child.pid)));
  }
  setTimeout(() => process.exit(0), PROGRAM_LIFETIME_MS);
};

const server = async () => {
  const child = NodeChildProcess.spawn(process.execPath, [script, "agent", dir], {
    stdio: ["pipe", "inherit", "inherit"],
    windowsHide: true,
  });
  await new Promise((resolve) => child.once("spawn", resolve));
  const pid = child.pid!;
  const job = windowsKillJob(pid);
  if (job === undefined) throw new Error("The agent could not be put in a job object.");
  const expected = CASE_NAMES.filter((program) => program !== "browser" || browserPath());
  const started = () => expected.every((program) => NodeFS.existsSync(pidFile(program)));
  for (let waited = 0; waited < START_LIMIT_MS && !started(); waited += 200) {
    await NodeTimersPromises.setTimeout(200);
  }
  // Lets the last window appear.
  await NodeTimersPromises.setTimeout(1_500);
  if (name === "--record") {
    const held = new Set(job.pids());
    const list = NodeChildProcess.execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-Command",
        'Get-CimInstance Win32_Process | Sort-Object CreationDate | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $($_.Name)" }',
      ],
      { encoding: "utf8", windowsHide: true },
    );
    const rows = list.split(/\r?\n/).filter((row) => held.has(Number(row.split(" ")[0])));
    console.log(`Agent ${pid}, its processes as pid, parent, name:\n${rows.join("\n")}\n`);
  }
  const exited = new Promise((resolve) => child.once("exit", resolve));
  NodeChildProcess.execFileSync("taskkill.exe", [
    ...spareStartedPrograms("taskkill.exe", ["/PID", String(pid), "/T", "/F"]),
  ]);
  await exited;
  job.stop();
  releaseStartedPrograms();
  process.exit(0);
};

const check = async () => {
  if (process.platform !== "win32") {
    console.error("This check runs on Windows only.");
    process.exit(2);
  }
  const folder = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "concordia-cleanup-"));
  const record = process.argv.includes("--record") ? ["--record"] : [];
  console.log("Starting one program per case. A few minimized windows appear and close again.\n");
  let failed = 0;
  const pids = new Map<Case, string>();
  try {
    const run = NodeChildProcess.spawn(process.execPath, [script, "server", folder, ...record], {
      stdio: "inherit",
      windowsHide: true,
    });
    const code = await new Promise<number | null>((resolve) => run.once("exit", resolve));
    if (code !== 0) {
      failed += 1;
      console.log(`FAIL  the small server ended with code ${code}`);
    }
    await NodeTimersPromises.setTimeout(2_000);
    for (const program of CASE_NAMES) {
      const [label, expected] = CASES[program];
      const file = NodePath.join(folder, `${program}.pid`);
      const written = NodeFS.existsSync(file) ? NodeFS.readFileSync(file, "utf8").trim() : "";
      if (written === "") {
        const skipped = program === "browser" && browserPath() === undefined;
        if (!skipped) failed += 1;
        console.log(`${skipped ? "SKIP" : "FAIL"}  ${label}: it never started`);
        continue;
      }
      pids.set(program, written);
      const actual = isRunning(Number(written)) ? "stays" : "goes";
      if (actual !== expected) failed += 1;
      const note = written.startsWith("refused") ? " (Windows refused to start it)" : "";
      console.log(
        `${actual === expected ? "PASS" : "FAIL"}  ${label}: expected ${expected}, ${actual}${note}`,
      );
    }
  } finally {
    NodeFS.writeFileSync(doneFile(folder), "");
    await NodeTimersPromises.setTimeout(1_500);
    // A browser cannot watch for the end, so one that wrongly stayed is ended by its own pid.
    const browser = Number(pids.get("browser"));
    if (browser > 0 && isRunning(browser)) process.kill(browser);
    try {
      NodeFS.rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      console.log(`Could not remove ${folder}`);
    }
  }
  console.log(failed === 0 ? "\nAll cases passed." : `\n${failed} failed.`);
  process.exit(failed === 0 ? 0 : 1);
};

if (role === "program") program();
else if (role === "agent") agent();
else if (role === "server") await server();
else await check();
