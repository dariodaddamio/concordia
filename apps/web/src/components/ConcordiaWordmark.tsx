import type { ComponentPropsWithoutRef } from "react";

export function ConcordiaWordmark(props: Omit<ComponentPropsWithoutRef<"img">, "src" | "alt">) {
  return <img {...props} alt="" src="/concordia.png" />;
}
