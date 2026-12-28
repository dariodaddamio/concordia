interface Rule {
  readonly allow: boolean;
  readonly pattern: string;
}

/** Whether a program may read this path and query. */
export type RobotsRules = (path: string) => boolean;

export const ALLOW_ALL: RobotsRules = () => true;
export const REFUSE_ALL: RobotsRules = () => false;

/** `*` is any run of characters and a last `$` the end. Greedy and without backtracking. */
const matches = (pattern: string, path: string) => {
  const anchored = pattern.endsWith("$");
  const [first = "", ...parts] = (anchored ? pattern.slice(0, -1) : pattern).split("*");
  if (!path.startsWith(first)) return false;
  if (parts.length === 0) return !anchored || path === first;
  const last = anchored ? parts.pop()! : undefined;
  let at = first.length;
  for (const part of parts) {
    const found = path.indexOf(part, at);
    if (found === -1) return false;
    at = found + part.length;
  }
  return last === undefined || (path.length - last.length >= at && path.endsWith(last));
};

// `%7Efoo` and `~foo` name one path, so both sides are compared in one spelling.
const normalize = (path: string) =>
  path
    .replace(/%([0-9a-f]{2})/gi, (escape, hex: string) => {
      const character = String.fromCharCode(Number.parseInt(hex, 16));
      return /[\w.~-]/.test(character) ? character : escape.toUpperCase();
    })
    .replace(/[^\x20-\x7e]+/g, (run) => encodeURIComponent(run.toWellFormed()));

/** Reads robots.txt by RFC 9309: the groups naming `agent`, or else those for `*`. */
export const parseRobotsTxt = (text: string, agent: string): RobotsRules => {
  const named: Array<Rule> = [];
  const general: Array<Rule> = [];
  let isNamed = false;
  let hasNamedGroup = false;
  let isGeneral = false;
  let inRules = true;
  for (const line of text.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/)) {
    const content = line.split("#", 1)[0]!;
    const colon = content.indexOf(":");
    if (colon === -1) continue;
    const key = content.slice(0, colon).trim().toLowerCase();
    const value = content.slice(colon + 1).trim();
    if (key === "user-agent") {
      if (inRules) isNamed = isGeneral = inRules = false;
      if (value === "*") isGeneral = true;
      else if (/^[\w-]*/.exec(value)![0].toLowerCase() === agent) isNamed = hasNamedGroup = true;
    } else if (key === "allow" || key === "disallow") {
      inRules = true;
      if (value === "") continue;
      const rule = { allow: key === "allow", pattern: normalize(value) };
      if (isNamed) named.push(rule);
      if (isGeneral) general.push(rule);
    }
  }
  const rules = hasNamedGroup ? named : general;
  return (rawPath) => {
    const path = normalize(rawPath);
    let best: Rule | undefined;
    for (const rule of rules) {
      const isLonger = best === undefined || rule.pattern.length > best.pattern.length;
      const winsTie = rule.allow && rule.pattern.length === best?.pattern.length;
      if ((isLonger || winsTie) && matches(rule.pattern, path)) best = rule;
    }
    return best?.allow ?? true;
  };
};
