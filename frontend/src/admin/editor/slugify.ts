const MAX_SLUG_LENGTH = 80;

/**
 * Suggests a URL slug for a title. The result matches the backend's slug rule
 * (`^[a-z0-9]+(?:-[a-z0-9]+)*$`), or is "" when the title has no usable characters.
 */
export function slugify(title: string): string {
  const slug = title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "") // drop combining accents: "é" -> "e"
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return slug.slice(0, MAX_SLUG_LENGTH).replace(/-+$/, "");
}
