export function escapeHtml(s: string): string {
  return s.replace(
    /[&<>"']/g,
    (ch) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[ch as string]!,
  );
}

export function truncate(s: string, max: number): string {
  return s.length > max ? s.slice(0, max) + "\u2026" : s;
}

export function formatUnixSec(sec: number): string {
  return new Date(sec * 1000).toLocaleString("ja-JP", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function getInitials(name: string | null | undefined, email: string): string {
  const segmenter =
    typeof Intl.Segmenter === "function"
      ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
      : null;
  // Legacy browsers still keep complete code points rather than UTF-16 halves.
  const graphemes = (value: string): string[] =>
    segmenter
      ? Array.from(segmenter.segment(value), ({ segment }) => segment)
      : Array.from(value);

  const words = name?.trim().split(/\s+/u).filter(Boolean) ?? [];
  const initials = words
    .slice(0, 2)
    .map((word) => graphemes(word)[0] ?? "")
    .join("");
  const value = (initials || graphemes(email ?? "")[0] || "?").toUpperCase();
  return graphemes(value).slice(0, 2).join("");
}
