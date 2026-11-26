import * as fs from "fs";
import * as path from "path";

describe("BlogPostPage.css", () => {
  it("keeps inline images in the post body inside the column", () => {
    const css = fs.readFileSync(path.join(__dirname, "BlogPostPage.css"), "utf8");
    const rule = css.match(/\.blog-post-page__body img\s*\{([^}]*)\}/);
    expect(rule).not.toBeNull();
    const body = rule![1].replace(/\s+/g, "");
    expect(body).toContain("max-width:100%");
    expect(body).toContain("height:auto");
  });
});
