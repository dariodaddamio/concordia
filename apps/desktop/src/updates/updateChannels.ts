// Preview builds share nightly branding but ship without an update feed.
const PRERELEASE_VERSION_PATTERN = /^[^-+]+-(?:nightly|preview)\.\d{8}\.\d+$/;

const EARLY_VERSION_PATTERN = /^[^-+]+-alpha\.\d+$/;

export function isEarlyDesktopVersion(version: string): boolean {
  return EARLY_VERSION_PATTERN.test(version);
}

export function isNightlyDesktopVersion(version: string): boolean {
  return PRERELEASE_VERSION_PATTERN.test(version);
}
