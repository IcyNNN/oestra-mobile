/** DocumentPicker / ImagePicker sometimes omit `name` / `fileName`; avoid showing "undefined". */
export function displayFileNameFromUri(
  name: string | undefined | null,
  uri: string,
  fallback = "附件",
): string {
  const n = typeof name === "string" ? name.trim() : "";
  if (n) return n.slice(0, 240);
  try {
    const noQuery = uri.split("?")[0] ?? uri;
    const seg = noQuery.split(/[/\\]/).pop() ?? "";
    const decoded = decodeURIComponent(seg);
    const base = decoded.trim() || fallback;
    return base.slice(0, 240);
  } catch {
    return fallback;
  }
}
