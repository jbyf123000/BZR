export function isTailscaleHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase();
  if (host.endsWith(".ts.net")) return true;
  const parts = host.split(".");
  if (parts.length !== 4) return false;
  const octets = parts.map((part) => Number(part));
  if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) {
    return false;
  }
  return octets[0] === 100 && octets[1]! >= 64 && octets[1]! <= 127;
}

export function isAllowedWebOrigin(origin: string | undefined, webOrigin: string): boolean {
  if (!origin) return true;
  if (origin === webOrigin) return true;
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  if (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") return true;
  return isTailscaleHost(parsed.hostname);
}
