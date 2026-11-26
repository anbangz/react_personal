import * as React from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMockPhoto, createMockPost } from "../../mocks/factories";
import { PostArticle } from "./PostArticle";

describe("PostArticle", () => {
  it("renders title, UTC date, and markdown body", () => {
    render(
      <PostArticle
        post={createMockPost({
          title: "Hello",
          content: "## Section\n\nBody text",
          createdAt: "2026-01-01T03:00:00Z",
        })}
      />
    );

    expect(screen.getByRole("heading", { level: 1, name: "Hello" })).toBeInTheDocument();
    expect(screen.getByText("January 1, 2026")).toHaveAttribute(
      "datetime",
      "2026-01-01T03:00:00Z"
    );
    expect(screen.getByRole("heading", { level: 2, name: "Section" })).toBeInTheDocument();
    expect(screen.getByText("Body text").closest(".blog-post-page__body")).not.toBeNull();
  });

  it("omits the gallery and body when the post has neither", () => {
    const { container } = render(
      <PostArticle post={createMockPost({ content: "   ", photos: [] })} />
    );

    expect(container.querySelector(".blog-post-page__gallery")).toBeNull();
    expect(container.querySelector(".blog-post-page__body")).toBeNull();
  });

  it("tolerates a post without a photos array", () => {
    const post = { ...createMockPost(), photos: undefined } as unknown as Parameters<
      typeof PostArticle
    >[0]["post"];
    render(<PostArticle post={post} />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("labels uncaptioned photos by position and wraps the lightbox around", async () => {
    render(
      <PostArticle
        post={createMockPost({
          photos: [
            createMockPhoto({ src: "https://example.com/1.jpg", caption: "" }),
            createMockPhoto({ src: "https://example.com/2.jpg", caption: undefined }),
          ],
        })}
      />
    );

    await userEvent.click(screen.getByRole("button", { name: "View photo: Photo 1" }));
    const dialog = screen.getByRole("dialog");
    await userEvent.click(screen.getByLabelText("Previous photo"));
    expect(dialog.querySelector("img")).toHaveAttribute("src", "https://example.com/2.jpg");
  });
});

describe("PostArticle inside a form", () => {
  it("opening a gallery photo never submits the surrounding form (admin live preview)", async () => {
    const onSubmit = jest.fn((e: React.FormEvent) => e.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <PostArticle
          post={createMockPost({
            photos: [createMockPhoto({ src: "https://example.com/1.jpg", caption: "Beach" })],
          })}
        />
      </form>
    );

    await userEvent.click(screen.getByRole("button", { name: "View photo: Beach" }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
