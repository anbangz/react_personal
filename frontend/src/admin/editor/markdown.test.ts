import { insertBlock, photoMarkdown } from "./markdown";

describe("photoMarkdown", () => {
  it("renders an image with the caption as alt text", () => {
    expect(photoMarkdown({ src: "https://p.example.com/a.jpg", caption: "Sunset", order: 0 })).toBe(
      "![Sunset](https://p.example.com/a.jpg)"
    );
  });

  it("allows an empty caption", () => {
    expect(photoMarkdown({ src: "https://p.example.com/a.jpg", order: 0 })).toBe(
      "![](https://p.example.com/a.jpg)"
    );
  });

  it("escapes brackets in the caption and parens/spaces in the url", () => {
    expect(
      photoMarkdown({ src: "https://p.example.com/a (1).jpg", caption: "A [big] \\ day", order: 0 })
    ).toBe("![A \\[big\\] \\\\ day](https://p.example.com/a%20%281%29.jpg)");
  });
});

describe("insertBlock", () => {
  it("appends as its own paragraph when there is no cursor", () => {
    expect(insertBlock("Intro", null, "![](u)")).toEqual({
      text: "Intro\n\n![](u)",
      cursor: "Intro\n\n![](u)".length,
    });
  });

  it("inserts into empty text without padding", () => {
    expect(insertBlock("", null, "X")).toEqual({ text: "X", cursor: 1 });
  });

  it("inserts at the cursor, separated by blank lines", () => {
    expect(insertBlock("one two", 3, "X")).toEqual({ text: "one\n\nX\n\n two", cursor: 6 });
  });

  it("reuses newlines that are already there", () => {
    expect(insertBlock("one\n\ntwo", 5, "X")).toEqual({ text: "one\n\nX\n\ntwo", cursor: 6 });
    expect(insertBlock("one\n", 4, "X")).toEqual({ text: "one\n\nX", cursor: 6 });
  });

  it("clamps an out-of-range cursor", () => {
    expect(insertBlock("ab", 10, "X")).toEqual({ text: "ab\n\nX", cursor: 5 });
  });
});
