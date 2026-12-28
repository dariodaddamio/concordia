/**
 * An icon that came with the data itself. An address would tell its server, or an icon service,
 * which sites a chat is about, so those show the app's own icon.
 */
function embeddedIcon(url: string | undefined): string | null {
  return url !== undefined && url.length <= 4096 && /^data:image\//i.test(url) ? url : null;
}

export function toolActivityFaviconUrl(
  icon: {
    readonly faviconUrl?: string | undefined;
    readonly faviconUrlDark?: string | undefined;
  },
  appearance: "light" | "dark",
): string | null {
  return (
    (appearance === "dark" ? embeddedIcon(icon.faviconUrlDark) : null) ??
    embeddedIcon(icon.faviconUrl)
  );
}
