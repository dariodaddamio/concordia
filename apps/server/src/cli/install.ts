import * as Console from "effect/Console";
import { Command } from "effect/cli";

export const installCommand = Command.make("install").pipe(
  Command.withDescription("Show CLI installation availability."),
  Command.withHandler(() => Console.log("Concordia has no published releases yet.")),
);
