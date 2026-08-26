export function isAllowedWebOrigin(origin: string | undefined, webOrigin: string): boolean {
  if (!origin) return true;
  if (origin === webOrigin) return true;
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") return true;
  return parsed.hostname.endsWith(".ts.net");
}
