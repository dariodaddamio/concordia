import { describe, expect, it } from "vite-plus/test";

import { errorForSharing, redactForSharing } from "./redactText.ts";

// Built from parts, so that no secret scanner takes these made-up values for real ones.
const secret = (...parts: ReadonlyArray<string>) => parts.join("");
const random = "9fQ2xLr7TzVb4KmW8sHd3NcY6pJg1RtE5uAa";

describe("redactForSharing", () => {
  it.each([
    ["GitHub token", `clone failed for ${secret("ghp", "_", random)}`],
    ["GitHub app token", `refused ${secret("ghu", "_", random)}`],
    ["fine-grained GitHub token", `refused ${secret("github", "_pat_", "11ABCDEFG0", random)}`],
    ["GitLab token", secret("glpat", "-", random.slice(0, 20))],
    ["Anthropic key", `401 for ${secret("sk", "-ant-api03-", random, "-", random, "AA")}`],
    ["OpenAI key", `key ${secret("sk", "-proj-", random)} is over its limit`],
    ["Slack token", secret("xoxb", "-123456789012-", random)],
    ["AWS key id", secret("AKIA", "IOSFODNN7EXAMPLE").replace("EXAMPLE", random.slice(0, 7))],
    ["Google key", secret("AIza", "Sy", random)],
    ["Tailscale key", secret("tskey", "-auth-", random)],
    ["JSON web token", secret("eyJhbGciOiJIUzI1NiJ9", ".", "eyJzdWIiOiI5ZlEyeExyIn0", ".", random)],
    ["bearer header", `authorization: Bearer ${random}`],
    ["cookie", `Cookie: theme=dark; session=${random}`],
    ["JSON field", `{"refresh_token": "${random}", "ok": true}`],
    ["environment value", `spawn failed with DATABASE_URL=postgres://${random}`],
    ["quoted environment value", `MY_THING="a ${random} b"`],
    ["URL with a password", `cannot reach postgres://admin:${random}@db.example.test/app`],
    ["pairing link", `open https://box.example.test/pair#token=${random}`],
    ["socket ticket", `wss closed: https://box.example.test/ws?wsTicket=${random}`],
    ["private key", `-----BEGIN PRIVATE KEY-----\n${random}\n-----END PRIVATE KEY-----`],
    ["bare random value", `unexpected ${random}${random}`],
  ])("takes out a %s", (_kind, text) => {
    const redacted = redactForSharing(text);
    expect(redacted).not.toContain(random.slice(0, 7));
    expect(redacted).toMatch(/REDACTED|example\.test\/(?:pair|ws)/);
  });

  it("takes out e-mail addresses and the name in the home folder", () => {
    for (const path of [
      "/home/anna/work/app.ts",
      "/Users/anna/work/app.ts",
      "C:\\Users\\Anna Example\\work\\app.ts",
      "C:\\\\Users\\\\Anna\\\\work\\\\app.ts",
      "file:///C:/Users/Anna/work/app.ts",
    ]) {
      const redacted = redactForSharing(`ENOENT: ${path}, mailto anna.example+x@mail.example.test`);
      expect(redacted).not.toMatch(/anna|example\.test/i);
      expect(redacted).toContain("~");
      expect(redacted).toContain("app.ts");
    }
    expect(redactForSharing("read /srv/people/anna/x.ts", ["/srv/people/anna"])).toBe(
      "read ~/x.ts",
    );
  });

  it("leaves an ordinary error readable", () => {
    const text =
      "Error: spawn git ENOENT\n    at run (node_modules/.pnpm/effect@4.2.0/run.ts:12:3)";
    expect(redactForSharing(text)).toBe(text);
  });
});

it("errorForSharing leaves out what a person or a file wrote", () => {
  const shared = errorForSharing(
    [
      'SchemaError: Expected a string, got {"text":"please cancel my contract with Example Ltd now"}',
      "  const salary = 4200;",
      "    at decode (packages/contracts/src/rpc.ts:4:2)",
      'Caused by: Error: "please cancel my contract with Example Ltd now" was refused',
    ].join("\n"),
  );
  expect(shared).not.toMatch(/contract with|salary/);
  expect(shared).toContain("SchemaError: Expected a string");
  expect(shared).toContain("packages/contracts/src/rpc.ts:4:2");
  expect(shared).toContain("was refused");
});
