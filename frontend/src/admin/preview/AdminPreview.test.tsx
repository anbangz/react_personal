import * as React from "react";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { Route, Routes } from "react-router-dom";
import { server } from "../../mocks/server";
import { createMockPhoto, createMockPost } from "../../mocks/factories";
import { renderWithProviders } from "../../test-utils";
import { AdminPreview } from "./AdminPreview";

const draft = createMockPost({
  slug: "my-draft",
  title: "My Draft",
  content: "# Draft heading\n\nSome draft words.",
  published: false,
  createdAt: "2026-03-02T00:00:00Z",
  photos: [
    createMockPhoto({ src: "https://example.com/a.jpg", caption: "Photo A" }),
    createMockPhoto({ src: "https://example.com/b.jpg", caption: "Photo B" }),
  ],
});

function renderPreview(slug: string) {
  return renderWithProviders(
    <Routes>
      <Route path="/admin" element={<p>Admin list</p>} />
      <Route path="/admin/preview/:slug" element={<AdminPreview />} />
    </Routes>,
    { routerProps: { initialEntries: [`/admin/preview/${slug}`] } }
  );
}

describe("AdminPreview (R1)", () => {
  it("renders a draft fetched from the admin API with the public post markup", async () => {
    const requested: string[] = [];
    server.use(
      http.get("*/admin/posts/:slug", ({ request, params }) => {
        requested.push(String(params.slug));
        expect(request.credentials).toBe("include");
        return HttpResponse.json(draft);
      })
    );
    renderPreview("my-draft");

    const title = await screen.findByRole("heading", { level: 1, name: "My Draft" });
    expect(requested).toEqual(["my-draft"]);
    expect(title).toHaveClass("blog-post-page__title");
    const article = title.closest("article")!;
    expect(article.closest(".blog-post-page")).not.toBeNull();
    expect(within(article).getByText("March 2, 2026")).toHaveClass(
      "blog-post-page__date"
    );
    expect(
      within(article).getByRole("heading", { name: "Draft heading" }).closest(
        ".blog-post-page__body"
      )
    ).not.toBeNull();
    expect(within(article).getByText("Some draft words.").tagName).toBe("P");
    expect(within(article).getByAltText("Photo A")).toHaveClass(
      "blog-post-page__gallery-img"
    );
  });

  it("gallery opens the same lightbox as the public page", async () => {
    server.use(http.get("*/admin/posts/:slug", () => HttpResponse.json(draft)));
    renderPreview("my-draft");

    await userEvent.click(
      await screen.findByRole("button", { name: /view photo: photo b/i })
    );

    const dialog = screen.getByRole("dialog");
    expect(dialog.querySelector("img")).toHaveAttribute("alt", "Photo B");
    await userEvent.click(screen.getByLabelText("Next photo"));
    expect(dialog.querySelector("img")).toHaveAttribute("alt", "Photo A");
    await userEvent.click(screen.getByLabelText("Close"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("AdminPreview banner (R2)", () => {
  it("shows a Draft preview banner with links to edit and the list", async () => {
    server.use(http.get("*/admin/posts/:slug", () => HttpResponse.json(draft)));
    renderPreview("my-draft");

    const banner = await screen.findByRole("region", { name: /draft preview/i });
    expect(
      within(banner).getByRole("heading", { name: /draft preview/i })
    ).toBeInTheDocument();
    expect(within(banner).getByRole("link", { name: /edit/i })).toHaveAttribute(
      "href",
      "/admin/edit/my-draft"
    );
    expect(within(banner).getByRole("link", { name: /all posts/i })).toHaveAttribute(
      "href",
      "/admin"
    );
    expect(within(banner).getByText(/not on \/blog yet/i)).toBeInTheDocument();
  });

  it("says when the previewed post is already published", async () => {
    server.use(
      http.get("*/admin/posts/:slug", () =>
        HttpResponse.json({ ...draft, published: true })
      )
    );
    renderPreview("my-draft");

    const banner = await screen.findByRole("region", { name: /draft preview/i });
    expect(within(banner).getByText(/published/i)).toBeInTheDocument();
    expect(within(banner).getByText("/blog/my-draft")).toBeInTheDocument();
  });
});

describe("AdminPreview errors (R4, R5)", () => {
  it("shows a not-found message with a link back to the list on 404", async () => {
    server.use(
      http.get("*/admin/posts/:slug", () =>
        HttpResponse.json({ error: "post not found" }, { status: 404 })
      )
    );
    renderPreview("missing");

    expect(await screen.findByText(/no post with the slug/i)).toBeInTheDocument();
    expect(screen.getByText("missing")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /edit/i })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("link", { name: /back to posts/i }));
    expect(await screen.findByText("Admin list")).toBeInTheDocument();
  });

  it("shows other errors with Try again and a link to the list", async () => {
    let calls = 0;
    server.use(
      http.get("*/admin/posts/:slug", (): Response => {
        calls += 1;
        if (calls === 1) {
          return HttpResponse.json({ error: "database down" }, { status: 500 });
        }
        return HttpResponse.json(draft);
      })
    );
    renderPreview("my-draft");

    expect(await screen.findByRole("alert")).toHaveTextContent(/database down/);
    expect(screen.getByRole("link", { name: /back to posts/i })).toHaveAttribute(
      "href",
      "/admin"
    );
    await userEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(
      await screen.findByRole("heading", { level: 1, name: "My Draft" })
    ).toBeInTheDocument();
  });
});
