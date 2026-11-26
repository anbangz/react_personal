import { Photo } from "../../blog/types";

function escapeAlt(text: string): string {
  return text.replace(/[\\[\]]/g, (ch) => `\\${ch}`);
}

function escapeUrl(url: string): string {
  return url.replace(
    /[\s()]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`
  );
}

/** Markdown image for a photo: `![caption](url)`. */
export function photoMarkdown(photo: Photo): string {
  return `![${escapeAlt(photo.caption ?? "")}](${escapeUrl(photo.src)})`;
}

function separator(adjacent: string, atStart: boolean): string {
  if (adjacent === "") return "";
  const newlines = atStart
    ? adjacent.length - adjacent.replace(/\n+$/, "").length
    : adjacent.length - adjacent.replace(/^\n+/, "").length;
  return "\n".repeat(Math.max(0, 2 - newlines));
}

/**
 * Inserts `block` as its own paragraph at `cursor` (or at the end when null),
 * adding blank lines around it as needed. Returns the new text and the cursor
 * position just after the inserted block.
 */
export function insertBlock(
  text: string,
  cursor: number | null,
  block: string
): { text: string; cursor: number } {
  const at = cursor === null ? text.length : Math.min(Math.max(cursor, 0), text.length);
  const before = text.slice(0, at);
  const after = text.slice(at);
  const prefix = separator(before, true);
  const suffix = separator(after, false);
  return {
    text: `${before}${prefix}${block}${suffix}${after}`,
    cursor: before.length + prefix.length + block.length,
  };
}
