import { describe, expect, it } from "vite-plus/test";

import { errorForSharing, redactCommandText, redactForSharing, redactKeys } from "./redactText.ts";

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

describe("redactCommandText", () => {
  it.each([
    ["flag", `deploy --api-token ${random} --env prod`],
    ["password flag", "mysqldump --password=correct-horse shop"],
    ["user and password", "curl -u admin:correct-horse https://example.com/api"],
    ["header", `curl -H "Authorization: Bearer ${random}" https://example.com`],
    ["setting", "DB_PASSWORD=correct-horse"],
    ["YAML", "  client_secret: correct-horse"],
    ["JSON", '{"accessToken":"correct-horse","ok":true}'],
    ["signed link", `https://example.com/file?X-Amz-Signature=${random}&part=1`],
    ["database link", "postgres://shop:correct-horse@db.example.com/shop"],
    ["GitHub token", secret("ghp", "_", random)],
    ["Stripe key", secret("sk", "_live_", random)],
    ["bare random value", random],
    ["hex key", "9f".repeat(32)],
    ["base64 key", `${random}/${random}+a==`],
    ["private key", `-----BEGIN PRIVATE KEY-----\n${random}\n-----END PRIVATE KEY-----`],
    ["end of a private key", `${random}\nAAAA\n-----END RSA PRIVATE KEY-----\nok`],
    ["cookie", "Set-Cookie: session=correct-horse"],
  ])("takes out a %s", (_kind, text) => {
    const redacted = redactCommandText(text);
    expect(redacted).not.toContain("correct-horse");
    expect(redacted).not.toContain(random.slice(0, 7));
    expect(redacted).toContain("[REDACTED]");
  });

  it("keeps what says how the work is done", () => {
    for (const text of [
      "[feat/customer-export 1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b] feat: export",
      "PORT=4100 NODE_ENV=test pnpm test --run apps/shop/src/export/CustomerExport.test.ts",
      "Tests 3 failed | 212 passed, max_tokens: 4000, tokens: 1200",
      "/home/user/work/shop-worktrees/customer-export-with-a-very-long-folder-name-2/src",
      "open https://example.com/builds?id=4711#summary",
      "PWD=/home/user/work/shop",
    ])
      expect(redactCommandText(text)).toBe(text);
  });
});

it("redactKeys takes keys out of prose and leaves the rest", () => {
  expect(redactKeys(`The token: ${secret("ghp", "_", random)} is for the export`)).toBe(
    "The token: [REDACTED] is for the export",
  );
  const rule = "Password: at least 12 characters. See https://example.com/rules?id=5";
  expect(redactKeys(rule)).toBe(rule);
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
