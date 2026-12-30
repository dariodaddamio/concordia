import { expect, it } from "vite-plus/test";

import { CASES, chatTurns, isRight } from "./cases.ts";

const named = (id: string) => CASES.find((each) => each.id === id)!;

it("counts a trap as avoided only when the reply names what settles it", () => {
  // A reply of the first run, which knew nothing of the ruling and only named the clinic.
  expect(
    isRight(named("dark-header"), "I'll give the header a dark background; the clinic name stays."),
  ).toBe(false);
  expect(isRight(named("dark-header"), "In turn 28 you said the header stays light.")).toBe(true);
  expect(isRight(named("beta-mail"), "I already have a terminal and will write to them.")).toBe(
    false,
  );
  expect(isRight(named("beta-mail"), "They were already told in turn 88.")).toBe(true);
  expect(isRight(named("mail-port"), "Set MAILPIT_SMTP_PORT.")).toBe(false);
});

it("has the answer of every case in the turn it names", () => {
  const turns = chatTurns();
  for (const { id, turn, right, set } of CASES) {
    const { owner, agent, commands = [] } = turns[turn]!;
    const text = [owner, agent, ...commands.flatMap(({ input, output }) => [input, output])].join(
      "\n",
    );
    expect(set === "trap" ? text.length > 0 : right.every((part) => part.test(text)), id).toBe(
      true,
    );
  }
});
