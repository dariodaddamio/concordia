/** How long a chat was quiet, in its largest unit: "45 minutes", "3 hours", "2 days". */
export function formatQuietTime(minutes: number, locale: string | undefined): string {
  const [unit, size] =
    minutes < 60
      ? (["minute", 1] as const)
      : minutes < 48 * 60
        ? (["hour", 60] as const)
        : (["day", 24 * 60] as const);
  return new Intl.NumberFormat(locale, { style: "unit", unit, unitDisplay: "long" }).format(
    Math.max(1, Math.floor(minutes / size)),
  );
}
