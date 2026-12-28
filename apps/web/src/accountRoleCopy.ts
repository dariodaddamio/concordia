import type { AccountRole } from "@concordia/contracts";
import { msg } from "gt-react";

/** What people read about each role. The rules themselves are in `@concordia/shared/accountRoles`. */
export const ACCOUNT_ROLE_COPY = {
  none: {
    name: msg({ context: "an account without a role" })`No role`,
    line: msg(
      "Works as before: you can pick it for any chat, and its chats can hand work to other agents.",
    ),
  },
  lead: {
    name: msg({ context: "role of an account that hands out work" })`Lead`,
    line: msg(
      "You can pick it for new chats. Its chats can hand work to other agents, by default on a Worker account. At a limit, only another Lead account takes over.",
    ),
  },
  worker: {
    name: msg({ context: "role of an account that takes work from others" })`Worker`,
    line: msg(
      "Takes work that other chats hand over. You cannot pick it for a new chat, and its chats cannot hand work on. At a limit, only another Worker account takes over.",
    ),
  },
} as const satisfies Record<AccountRole | "none", unknown>;

export const ACCOUNT_ROLE_CHOICES = ["none", "lead", "worker"] as const;
export type AccountRoleChoice = (typeof ACCOUNT_ROLE_CHOICES)[number];
