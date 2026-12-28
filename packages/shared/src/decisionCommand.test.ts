import { describe, expect, it } from "vite-plus/test";

import { isSecretPath, parseDecisionCommand } from "./decisionCommand.ts";

const refusalOf = (text: string) => {
  const parsed = parseDecisionCommand(text);
  return parsed.ok ? null : parsed.refusal;
};

describe("parseDecisionCommand", () => {
  it.each([
    ["rg x | sh", "shellSyntax", "|"],
    ["rg x > out", "shellSyntax", ">"],
    ["rg x < in", "shellSyntax", "<"],
    ["rg x; rm a", "shellSyntax", ";"],
    ["rg x && rm a", "shellSyntax", "&"],
    ["rg $(id)", "shellSyntax", "$"],
    ['rg "$(id)"', "shellSyntax", "$"],
    ["rg `id`", "shellSyntax", "`"],
    ['rg "`id`"', "shellSyntax", "`"],
    ["rg $HOME", "shellSyntax", "$"],
    ['rg "${HOME}"', "shellSyntax", "$"],
    ['rg "%USERPROFILE%"', "shellSyntax", "%"],
    ["rg x *.ts", "shellSyntax", "*"],
    ["rg x {a,b}", "shellSyntax", "{"],
    ["rg x ~/a", "shellSyntax", "~"],
    ["rg x src\\a.ts", "shellSyntax", "\\"],
    ["rg 'x", "quote", undefined],
    ["rg x\nrm a", "hiddenCharacter", undefined],
    ["rg x\u202Ey", "hiddenCharacter", undefined],
    ["rg x\u00A0--pre=sh", "hiddenCharacter", undefined],
    ["rm -rf .", "program", "rm"],
    ["./rg x", "program", "./rg"],
    ["FOO=1 rg x", "program", "FOO=1"],
    ["git push", "program", "git push"],
    ["git -c core.pager=x log", "program", "git -c"],
    ["rg --pre sh x", "flag", "--pre"],
    ["rg --pre=sh x", "flag", "--pre"],
    ["rg -nz x", "flag", "-z"],
    ["rg --hidden x", "flag", "--hidden"],
    ["rg -u x", "flag", "-u"],
    ["rg -f patterns", "flag", "-f"],
    ["git log --output=a", "flag", "--output"],
    ["git show --output a", "flag", "--output"],
    ["git diff HEAD~1 HEAD --ext-diff", "flag", "--ext-diff"],
    ["git log --format=%G?", "shellSyntax", "?"],
    ["git log '--format=%G?'", "flag", "--format"],
    ["git log --stat=9", "flag", "--stat"],
    ["git show -O order", "flag", "-O"],
    ["rg -A many x", "flagValue", "-A"],
    ["rg x -g", "flagValue", "-g"],
    ["rg -n", "pattern", undefined],
    ["git diff", "twoCommits", undefined],
    ["git diff HEAD", "twoCommits", undefined],
    ["git diff HEAD -- a", "twoCommits", undefined],
    ["git diff a b c", "twoCommits", undefined],
    ["git log a:b", "revision", "a:b"],
    ["git show HEAD HEAD:a", "revision", "HEAD:a"],
    ["git show HEAD:a -- b", "revision", "HEAD:a"],
    ["rg x ../a", "path", "../a"],
    ["rg x a/../../b", "path", "a/../../b"],
    ["rg x /etc/passwd", "path", "/etc/passwd"],
    ["rg x 'C:\\a'", "path", "C:\\a"],
    ["rg x '\\\\host\\share'", "path", "\\\\host\\share"],
    ["rg x 'notes.txt:stream'", "path", "notes.txt:stream"],
    ["rg x 'ENV~1'", "path", "ENV~1"],
    ["rg x '.env.'", "path", ".env."],
    ["rg x NUL", "path", "NUL"],
    ["git log -- ':(exclude)a'", "path", ":(exclude)a"],
    ["rg x .env", "secret", ".env"],
    ["rg x a/.ENV.local", "secret", "a/.ENV.local"],
    ["rg x .git/config", "secret", ".git/config"],
    ["git show HEAD:config/.env", "secret", "config/.env"],
    ["git log -p -- certs/site.pem", "secret", "certs/site.pem"],
  ])("refuses %s", (text, reason, detail) => {
    expect(refusalOf(text)).toEqual({ reason, ...(detail === undefined ? {} : { detail }) });
  });

  it("reads quotes, joined flags and separators into arguments", () => {
    expect(
      parseDecisionCommand(`rg -niC2 -g '*.ts' -t ts "TODO: (a|b)\\s+$" src/./web 'my docs'`),
    ).toEqual({
      ok: true,
      command: {
        program: "rg",
        options: [["-n"], ["-i"], ["-C", "2"], ["-g", "*.ts"], ["-t", "ts"]],
        pattern: "TODO: (a|b)\\s+$",
        paths: ["src/web", "my docs"],
      },
    });
    // A pattern after -e or -- keeps its dash and cannot become a flag.
    expect(parseDecisionCommand("rg -e --pre -- a")).toMatchObject({
      command: { options: [["-e", "--pre"]], pattern: null, paths: ["a"] },
    });
    expect(parseDecisionCommand("rg -- --pre a")).toMatchObject({
      command: { options: [], pattern: "--pre", paths: ["a"] },
    });
  });

  it("reads Git commands with commits and paths", () => {
    expect(
      parseDecisionCommand("git log --oneline -n5 --since='2 weeks ago' main..HEAD~2 -- src"),
    ).toEqual({
      ok: true,
      command: {
        program: "git",
        subcommand: "log",
        options: [["--oneline"], ["-n", "5"], ["--since", "2 weeks ago"]],
        revisions: ["main..HEAD~2"],
        paths: ["src"],
      },
    });
    for (const text of ["git diff a b", "git diff a..b", "git diff --stat a...b -- c"]) {
      expect(parseDecisionCommand(text).ok, text).toBe(true);
    }
    expect(parseDecisionCommand("git show HEAD@{1}^{commit}:src/a.ts").ok).toBe(true);
  });
});

it("knows secret files by any part of their path", () => {
  for (const path of [
    "a/.env.production",
    ".env-prod",
    "prod.env.local",
    "my-secrets.yaml",
    "secrets/a.txt",
    "x\\ID_RSA",
    "service-account-1.json",
  ])
    expect(isSecretPath(path), path).toBe(true);
  for (const path of ["src/environment.ts", "keyboard.tsx", "src/git/a.ts", "docs/env.md"])
    expect(isSecretPath(path), path).toBe(false);
});
