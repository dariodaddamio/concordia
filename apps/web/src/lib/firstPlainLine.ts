import { markdownPlainText } from "../components/chat/timelineMinimapItems";

/** The first sentence-like line of a message, without Markdown's marks. */
export function firstPlainLine(message: string): string {
  const lines = message.replace(/^(```|~~~)[^]*?(?:^\1|(?![^]))/gm, "").split("\n");
  const isHeading = (line: string) => /^\s*#{1,6}\s/.test(line);
  // A heading names what follows, so it stands in only where nothing follows.
  for (const line of [...lines.filter((one) => !isHeading(one)), ...lines.filter(isHeading)]) {
    const plain = markdownPlainText(line);
    if (plain !== "") return plain;
  }
  return "";
}
