const LOCAL_HOST_SUFFIXES = [".localhost", ".local", ".internal", ".home.arpa"];

// Links and images may be rendered but never fetched by the server, so the
// checks here only need to reject loopback/private hosts and raw IP literals.
export function isUnsafeExternalHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host.includes(".")) return true;
  if (host === "localhost" || LOCAL_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    return true;
  }
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(":")) return true;
  return false;
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: rejects control bytes in untrusted text
const CONTROL_OR_SPACE = /[\u0000- \u007f]/;

/** Public https link from untrusted model output; only ever rendered, never fetched. */
export function sanitizeExternalUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 500) return null;
  if (CONTROL_OR_SPACE.test(trimmed)) return null;

  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    if (isUnsafeExternalHost(url.hostname)) return null;
    return url.href;
  } catch {
    return null;
  }
}
