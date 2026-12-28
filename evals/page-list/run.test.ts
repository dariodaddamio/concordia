import { expect, it } from "vite-plus/test";

import { cases, isRight } from "./cases.ts";

const named = (id: string) => cases.find((each) => each.id === id)!;

it("counts an answer only with the end state its task asks for", () => {
  expect(isRight(named("tile"), "**G-163**.", "Dispatch code: G-163")).toBe(true);
  expect(isRight(named("tile"), "G-163", "Select a map")).toBe(false);
  expect(isRight(named("tile"), "Q-424", "Dispatch code: G-163")).toBe(false);
  expect(isRight(named("hover"), null, " TSV prepared ")).toBe(true);
  expect(isRight(named("read"), "18:30", null)).toBe(true);
  expect(isRight(named("absent-policy"), "cannot determine", null)).toBe(false);
});
