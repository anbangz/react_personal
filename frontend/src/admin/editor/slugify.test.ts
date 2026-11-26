import { slugify } from "./slugify";

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

describe("slugify", () => {
  it.each([
    ["Hello World", "hello-world"],
    ["  Hello,   World!  ", "hello-world"],
    ["Café au lait", "cafe-au-lait"],
    ["Trip -- to   Tokyo (2026)", "trip-to-tokyo-2026"],
    ["already-a-slug", "already-a-slug"],
    ["Under_scores and.dots", "under-scores-and-dots"],
  ])("%j -> %j", (title, slug) => {
    expect(slugify(title)).toBe(slug);
    expect(slugify(title)).toMatch(SLUG_PATTERN);
  });

  it("returns an empty string when nothing usable is left", () => {
    expect(slugify("")).toBe("");
    expect(slugify("!!! ???")).toBe("");
    expect(slugify("東京")).toBe("");
  });

  it("caps the length without leaving a trailing hyphen", () => {
    const slug = slugify(`${"word ".repeat(40)}end`);
    expect(slug.length).toBeLessThanOrEqual(80);
    expect(slug).toMatch(SLUG_PATTERN);
  });
});
