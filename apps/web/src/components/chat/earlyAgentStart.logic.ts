/** Shorter than the server's idle time, so an agent stays up while a long message is typed. */
const ASK_AGAIN_MS = 60_000;

export type TypingKeyEvent = Pick<
  KeyboardEvent,
  "isTrusted" | "key" | "keyCode" | "isComposing" | "ctrlKey" | "altKey" | "metaKey"
> & { getModifierState(key: string): boolean };

/** A person pressing a key that writes. Drafts, dictation, pastes and scripts change text without one. */
export function isTypingKey(event: TypingKeyEvent): boolean {
  if (!event.isTrusted) return false;
  // An input method or a phone's keyboard hides which key it was.
  if (event.isComposing || event.keyCode === 229) return true;
  if (event.key.length !== 1) return false;
  // AltGr writes characters such as @ and reads as Ctrl+Alt on Windows.
  return event.getModifierState("AltGraph") || !(event.ctrlKey || event.altKey || event.metaKey);
}

export interface AgentAsk {
  readonly threadKey: string;
  readonly at: number;
}

export function shouldAskForAgent(last: AgentAsk | null, next: AgentAsk): boolean {
  return last?.threadKey !== next.threadKey || next.at - last.at >= ASK_AGAIN_MS;
}
