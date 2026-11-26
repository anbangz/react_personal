import * as React from "react";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { Route, Routes } from "react-router-dom";
import { server } from "../../mocks/server";
import { createMockPhoto, createMockPost } from "../../mocks/factories";
import { renderWithProviders } from "../../test-utils";
import { BlogPost, Photo } from "../../blog/types";
import { Blog } from "../../views/blog/Blog";
import { AdminRoutes } from "../AdminRoutes";

jest.mock("../navigate", () => ({ navigateTo: jest.fn(), replaceTo: jest.fn() }));

const user = {
  id: "user_1",
  email: "anbang@example.com",
  firstName: "Anbang",
  lastName: "Zhang",
};

interface UploadedFile {
  name: string;
  type: string;
}

/** Untyped JSON response, so one handler can return a post or an error body. */
function json(body: unknown, init?: ResponseInit): Response {
  return HttpResponse.json(body as Record<string, unknown>, init);
}

/** An in-memory stand-in for the admin + public posts API. */
class FakeApi {
  posts: BlogPost[] = [];
  uploads: UploadedFile[] = [];
  createBodies: Record<string, unknown>[] = [];
  updateBodies: Record<string, unknown>[] = [];
  deleted: string[] = [];
  failUploads = false;
  private uploadCount = 0;

  install() {
    server.use(
      http.get("*/auth/me", () => json(user)),
      http.get("*/admin/posts/:slug", ({ params }) => {
        const post = this.posts.find((p) => p.slug === params.slug);
        return post
          ? json(post)
          : json({ error: "post not found" }, { status: 404 });
      }),
      http.put("*/admin/posts/:slug", async ({ params, request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        this.updateBodies.push(body);
        const post = this.posts.find((p) => p.slug === params.slug);
        if (!post) {
          return json({ error: "post not found" }, { status: 404 });
        }
        if (typeof body.title === "string" && body.title.trim() === "") {
          return json({ error: "title cannot be empty" }, { status: 400 });
        }
        Object.assign(post, body, { updatedAt: "2026-11-27T00:00:00Z" });
        return json(post);
      }),
      http.delete("*/admin/posts/:slug", ({ params }) => {
        this.deleted.push(String(params.slug));
        this.posts = this.posts.filter((p) => p.slug !== params.slug);
        return new HttpResponse(null, { status: 204 });
      }),
      http.get("*/admin/posts", () =>
        json({
          posts: this.posts,
          total: this.posts.length,
          page: 1,
          limit: 20,
        })
      ),
      http.post("*/admin/posts", async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        this.createBodies.push(body);
        if (typeof body.title !== "string" || body.title.trim() === "") {
          return json({ error: "title is required" }, { status: 400 });
        }
        if (this.posts.some((p) => p.slug === body.slug)) {
          return json(
            { error: `slug already exists: ${String(body.slug)}` },
            { status: 400 }
          );
        }
        const post = createMockPost({
          id: `id-${this.posts.length + 1}`,
          slug: String(body.slug),
          title: String(body.title),
          summary: (body.summary as string | undefined) ?? "",
          content: String(body.content ?? ""),
          photos: (body.photos as Photo[] | undefined) ?? [],
          published: Boolean(body.published),
          createdAt: "2026-11-26T00:00:00Z",
          updatedAt: "2026-11-26T00:00:00Z",
        });
        this.posts.unshift(post);
        return json(post, { status: 201 });
      }),
      http.post("*/admin/photos", async ({ request }) => {
        if (this.failUploads) {
          return json({ error: "upload failed: S3 down" }, { status: 500 });
        }
        const form = await request.formData();
        const file = form.get("file") as unknown as UploadedFile;
        this.uploads.push({ name: file.name, type: file.type });
        this.uploadCount += 1;
        return json(
          { url: `https://photos.example.com/upload-${this.uploadCount}.jpg` },
          { status: 201 }
        );
      }),
      http.get("*/posts", () => {
        const published = this.posts.filter((p) => p.published);
        return json({
          posts: published,
          total: published.length,
          page: 1,
          limit: 10,
        });
      })
    );
  }
}

interface CanvasCall {
  width: number;
  height: number;
  type?: string;
  quality?: number;
}

let api: FakeApi;
let canvasCalls: CanvasCall[];

let scrollIntoView: jest.Mock;

beforeEach(() => {
  window.sessionStorage.clear();
  api = new FakeApi();
  api.install();
  canvasCalls = [];
  // jsdom has no layout, so no scrollIntoView.
  scrollIntoView = jest.fn();
  Element.prototype.scrollIntoView = scrollIntoView;

  // jsdom has no image decoding or canvas; fake a 4032x3024 phone photo.
  Object.defineProperty(window, "createImageBitmap", {
    configurable: true,
    writable: true,
    value: jest.fn(async () => ({ width: 4032, height: 3024, close: jest.fn() })),
  });
  jest
    .spyOn(HTMLCanvasElement.prototype, "getContext")
    .mockImplementation(
      () =>
        ({
          fillStyle: "",
          fillRect: jest.fn(),
          drawImage: jest.fn(),
        }) as unknown as CanvasRenderingContext2D
    );
  jest
    .spyOn(HTMLCanvasElement.prototype, "toBlob")
    .mockImplementation(function (
      this: HTMLCanvasElement,
      callback: BlobCallback,
      type?: string,
      quality?: number
    ) {
      canvasCalls.push({ width: this.width, height: this.height, type, quality });
      callback(new Blob(["jpeg-bytes"], { type: type ?? "image/png" }));
    });
});

afterEach(() => {
  jest.restoreAllMocks();
  delete (window as { createImageBitmap?: unknown }).createImageBitmap;
});

function renderAt(path: string) {
  return renderWithProviders(
    <Routes>
      <Route path="/" element={<p>Home page</p>} />
      <Route path="/blog" element={<Blog />} />
      <Route path="/admin/*" element={<AdminRoutes />} />
    </Routes>,
    { routerProps: { initialEntries: [path] } }
  );
}

function photoFile(name = "IMG_0001.HEIC.png", type = "image/png"): File {
  return new File([new Uint8Array(6_000_000)], name, { type });
}

async function waitForEditor() {
  return screen.findByLabelText(/^title/i);
}

describe("AdminEditor create and edit (R1)", () => {
  it("auto-fills a slug from the title until the slug is edited", async () => {
    renderAt("/admin/new");
    expect(await screen.findByRole("heading", { name: /new post/i })).toBeInTheDocument();

    await userEvent.type(await waitForEditor(), "Hello, World! Café");
    const slug = screen.getByLabelText(/^slug/i);
    expect(slug).toHaveValue("hello-world-cafe");

    await userEvent.clear(slug);
    await userEvent.type(slug, "my-own-slug");
    await userEvent.type(screen.getByLabelText(/^title/i), " again");
    expect(slug).toHaveValue("my-own-slug");
  });

  it("saving a new post creates a draft that appears in the list", async () => {
    renderAt("/admin/new");

    await userEvent.type(await waitForEditor(), "First Trip");
    await userEvent.type(screen.getByLabelText(/^summary/i), "A short summary");
    await userEvent.type(screen.getByLabelText(/^content/i), "Body text");
    await userEvent.click(screen.getByRole("button", { name: /^save/i }));

    // After the first save the post is edited in place and the slug is fixed.
    expect(await screen.findByRole("heading", { name: /edit post/i })).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: /^slug/i })).not.toBeInTheDocument();
    expect(api.createBodies).toEqual([
      expect.objectContaining({
        slug: "first-trip",
        title: "First Trip",
        summary: "A short summary",
        content: "Body text",
        published: false,
      }),
    ]);

    await userEvent.click(screen.getByRole("link", { name: /back to posts/i }));
    const row = (await screen.findByText("First Trip")).closest("li")!;
    expect(within(row).getByText("Draft")).toBeInTheDocument();
  });

  it("loads a post and saves edits to title, summary, content and published", async () => {
    api.posts = [
      createMockPost({
        slug: "existing",
        title: "Old title",
        summary: "Old summary",
        content: "Old content",
        published: false,
        photos: [createMockPhoto({ src: "https://photos.example.com/a.jpg", caption: "A", order: 0 })],
      }),
    ];
    renderAt("/admin/edit/existing");

    const title = await waitForEditor();
    await waitFor(() => expect(title).toHaveValue("Old title"));
    expect(screen.getByLabelText(/^summary/i)).toHaveValue("Old summary");
    expect(screen.getByLabelText(/^content/i)).toHaveValue("Old content");
    expect(screen.getByText("existing")).toBeInTheDocument();

    await userEvent.clear(title);
    await userEvent.type(title, "New title");
    await userEvent.clear(screen.getByLabelText(/^summary/i));
    await userEvent.type(screen.getByLabelText(/^summary/i), "New summary");
    await userEvent.clear(screen.getByLabelText(/^content/i));
    await userEvent.type(screen.getByLabelText(/^content/i), "New content");
    await userEvent.click(screen.getByLabelText(/^published/i));
    await userEvent.click(screen.getByRole("button", { name: /^save/i }));

    await waitFor(() => expect(api.updateBodies).toHaveLength(1));
    expect(api.updateBodies[0]).toEqual({
      title: "New title",
      summary: "New summary",
      content: "New content",
      photos: [{ src: "https://photos.example.com/a.jpg", caption: "A", order: 0 }],
      published: true,
    });
    expect(api.updateBodies[0]).not.toHaveProperty("slug");
    expect(await screen.findByText(/^Saved/)).toBeInTheDocument();
  });

  it("publishing a draft makes it appear on /blog", async () => {
    api.posts = [createMockPost({ slug: "soon", title: "Coming Soon", published: false })];
    const { unmount } = renderAt("/admin/edit/soon");

    await waitFor(() => expect(screen.getByLabelText(/^title/i)).toHaveValue("Coming Soon"));
    await userEvent.click(screen.getByLabelText(/^published/i));
    await userEvent.click(screen.getByRole("button", { name: /^save/i }));
    await waitFor(() => expect(api.updateBodies).toHaveLength(1));
    expect(await screen.findByText(/^Saved/)).toBeInTheDocument();
    unmount();

    renderAt("/blog");
    expect(await screen.findByText("Coming Soon")).toBeInTheDocument();
  });
});

describe("AdminEditor history state", () => {
  it("loads the post from the API even when history carries an older copy (e.g. after a reload)", async () => {
    api.posts = [createMockPost({ slug: "fresh", title: "Fresh title", content: "Fresh body" })];
    renderWithProviders(
      <Routes>
        <Route path="/admin/*" element={<AdminRoutes />} />
      </Routes>,
      {
        routerProps: {
          initialEntries: [
            {
              pathname: "/admin/edit/fresh",
              state: {
                post: createMockPost({ slug: "fresh", title: "Stale title", content: "Stale" }),
                justSaved: true,
              },
            },
          ],
        },
      }
    );

    await waitFor(() => expect(screen.getByLabelText(/^title/i)).toHaveValue("Fresh title"));
    expect(screen.getByLabelText(/^content/i)).toHaveValue("Fresh body");
  });
});

describe("AdminEditor preview (R2)", () => {
  it("updates as you type, in the public post body styles", async () => {
    renderAt("/admin/new");
    await userEvent.type(await waitForEditor(), "Preview Title");

    const preview = screen.getByRole("region", { name: /preview/i });
    expect(within(preview).getByRole("heading", { name: "Preview Title" })).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText(/^content/i), "## Section one");
    expect(within(preview).getByRole("heading", { name: "Section one" })).toBeInTheDocument();
    expect(preview.querySelector(".blog-post-page__body")).not.toBeNull();
  });
});

describe("AdminEditor photos (R3)", () => {
  it("resizes a chosen photo to a <=2048px JPEG before upload and adds it to the photos", async () => {
    renderAt("/admin/new");
    await waitForEditor();

    await userEvent.upload(screen.getByLabelText(/add photos/i), photoFile());

    const photos = await screen.findByRole("list", { name: /photos/i });
    expect(within(photos).getAllByRole("listitem")).toHaveLength(1);
    expect(within(photos).getByRole("img")).toHaveAttribute(
      "src",
      "https://photos.example.com/upload-1.jpg"
    );

    expect(canvasCalls).toEqual([
      { width: 2048, height: 1536, type: "image/jpeg", quality: 0.85 },
    ]);
    expect(api.uploads).toEqual([{ name: "IMG_0001.HEIC.jpg", type: "image/jpeg" }]);
  });

  it("photos can be captioned, reordered, removed and inserted into the content", async () => {
    api.posts = [
      createMockPost({
        slug: "trip",
        title: "Trip",
        content: "Intro",
        photos: [
          createMockPhoto({ src: "https://photos.example.com/one.jpg", caption: "One", order: 0 }),
          createMockPhoto({ src: "https://photos.example.com/two.jpg", caption: "", order: 1 }),
          createMockPhoto({ src: "https://photos.example.com/three.jpg", caption: "Three", order: 2 }),
        ],
      }),
    ];
    renderAt("/admin/edit/trip");
    await waitFor(() => expect(screen.getByLabelText(/^title/i)).toHaveValue("Trip"));

    await userEvent.type(screen.getByLabelText(/caption for photo 2/i), "Two");
    await userEvent.click(screen.getByRole("button", { name: /move photo 2 up/i }));
    await userEvent.click(screen.getByRole("button", { name: /remove photo 3/i }));
    // Photo "Two" is now first.
    await userEvent.click(screen.getByRole("button", { name: /insert photo 1/i }));

    expect(screen.getByLabelText(/^content/i)).toHaveValue(
      "Intro\n\n![Two](https://photos.example.com/two.jpg)"
    );

    await userEvent.click(screen.getByRole("button", { name: /^save/i }));
    await waitFor(() => expect(api.updateBodies).toHaveLength(1));
    expect(api.updateBodies[0].photos).toEqual([
      { src: "https://photos.example.com/two.jpg", caption: "Two", order: 0 },
      { src: "https://photos.example.com/one.jpg", caption: "One", order: 1 },
    ]);
    expect(api.updateBodies[0].content).toBe(
      "Intro\n\n![Two](https://photos.example.com/two.jpg)"
    );
  });

  it("an upload failure shows an error and keeps the form", async () => {
    api.failUploads = true;
    renderAt("/admin/new");
    await userEvent.type(await waitForEditor(), "Keep me");
    await userEvent.type(screen.getByLabelText(/^content/i), "Typed content");

    await userEvent.upload(screen.getByLabelText(/add photos/i), photoFile("beach.jpg", "image/jpeg"));

    expect(await screen.findByRole("alert")).toHaveTextContent(/beach\.jpg.*S3 down/i);
    expect(screen.getByLabelText(/^title/i)).toHaveValue("Keep me");
    expect(screen.getByLabelText(/^content/i)).toHaveValue("Typed content");
    expect(screen.queryByRole("list", { name: /photos/i })).not.toBeInTheDocument();
  });
});

describe("AdminEditor errors and delete (R4)", () => {
  it("a duplicate-slug error shows inline and keeps the edits", async () => {
    api.posts = [createMockPost({ slug: "taken", title: "Taken" })];
    renderAt("/admin/new");

    await userEvent.type(await waitForEditor(), "Taken");
    await userEvent.type(screen.getByLabelText(/^content/i), "My draft body");
    await userEvent.click(screen.getByRole("button", { name: /^save/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent("slug already exists: taken");
    expect(screen.getByRole("heading", { name: /new post/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/^title/i)).toHaveValue("Taken");
    expect(screen.getByLabelText(/^content/i)).toHaveValue("My draft body");

    // The slug is still editable and the next save can succeed.
    const slug = screen.getByLabelText(/^slug/i);
    await userEvent.clear(slug);
    await userEvent.type(slug, "taken-two");
    await userEvent.click(screen.getByRole("button", { name: /^save/i }));
    expect(await screen.findByRole("heading", { name: /edit post/i })).toBeInTheDocument();
  });

  it("a missing-title error shows inline", async () => {
    renderAt("/admin/new");
    await waitForEditor();
    await userEvent.type(screen.getByLabelText(/^content/i), "Only a body");
    await userEvent.click(screen.getByRole("button", { name: /^save/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent("title is required");
    expect(screen.getByLabelText(/^content/i)).toHaveValue("Only a body");
  });

  it("delete asks for confirmation in the page, then deletes and returns to the list", async () => {
    const confirmSpy = jest.spyOn(window, "confirm");
    api.posts = [
      createMockPost({ slug: "doomed", title: "Doomed" }),
      createMockPost({ slug: "keeper", title: "Keeper" }),
    ];
    renderAt("/admin/edit/doomed");
    await waitFor(() => expect(screen.getByLabelText(/^title/i)).toHaveValue("Doomed"));

    await userEvent.click(screen.getByRole("button", { name: /delete post/i }));
    expect(api.deleted).toEqual([]);
    const confirmBox = screen.getByRole("group", { name: /delete this post/i });

    await userEvent.click(within(confirmBox).getByRole("button", { name: /cancel/i }));
    expect(screen.queryByRole("group", { name: /delete this post/i })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /delete post/i }));
    await userEvent.click(
      within(screen.getByRole("group", { name: /delete this post/i })).getByRole("button", {
        name: /yes, delete/i,
      })
    );

    expect(await screen.findByText("Keeper")).toBeInTheDocument();
    expect(screen.queryByText("Doomed")).not.toBeInTheDocument();
    expect(api.deleted).toEqual(["doomed"]);
    expect(confirmSpy).not.toHaveBeenCalled();
  });
});

describe("AdminEditor not found (R5)", () => {
  it("an unknown slug shows not found with a link back to the list", async () => {
    renderAt("/admin/edit/nope");

    expect(await screen.findByText(/post not found/i)).toBeInTheDocument();
    await act(async () => {
      await userEvent.click(screen.getByRole("link", { name: /back to posts/i }));
    });
    expect(await screen.findByRole("heading", { name: /^posts$/i })).toBeInTheDocument();
  });
});

const NEW_DRAFT_KEY = "blog-admin-draft:new";

function unauthorized(): Response {
  return json({ error: "unauthorized" }, { status: 401 });
}

describe("AdminEditor drafts are never lost", () => {
  it("a 401 on save keeps the draft; after signing in again it is restored", async () => {
    const { unmount } = renderAt("/admin/new");
    await userEvent.type(await waitForEditor(), "Lost Trip");
    await userEvent.type(screen.getByLabelText(/^content/i), "Important words");
    expect(window.sessionStorage.getItem(NEW_DRAFT_KEY)).toContain("Important words");

    server.use(http.post("*/admin/posts", () => unauthorized()));
    await userEvent.click(screen.getByRole("button", { name: /^save/i }));

    expect(
      await screen.findByText(
        "Your session expired. Sign in again \u2014 your unsaved changes are kept."
      )
    ).toBeInTheDocument();
    unmount();

    // Back from AuthKit via returnTo=/admin/new.
    server.resetHandlers();
    api.install();
    renderAt("/admin/new");

    await waitFor(() => expect(screen.getByLabelText(/^title/i)).toHaveValue("Lost Trip"));
    expect(screen.getByLabelText(/^content/i)).toHaveValue("Important words");
    expect(screen.getByLabelText(/^slug/i)).toHaveValue("lost-trip");
    expect(screen.getByText("Restored unsaved changes")).toBeInTheDocument();
  });

  it("navigating away and back restores edits to an existing post; Discard reverts them", async () => {
    api.posts = [createMockPost({ slug: "existing", title: "Old title", content: "Old body" })];
    renderAt("/admin/edit/existing");
    const title = await waitForEditor();
    await waitFor(() => expect(title).toHaveValue("Old title"));

    await userEvent.clear(title);
    await userEvent.type(title, "Edited title");
    await userEvent.click(screen.getByRole("link", { name: /back to posts/i }));

    const row = (await screen.findByText("Old title")).closest("li")!;
    await userEvent.click(within(row).getByRole("link", { name: /edit/i }));

    await waitFor(() => expect(screen.getByLabelText(/^title/i)).toHaveValue("Edited title"));
    expect(screen.getByText("Restored unsaved changes")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /discard/i }));
    expect(screen.getByLabelText(/^title/i)).toHaveValue("Old title");
    expect(screen.queryByText("Restored unsaved changes")).not.toBeInTheDocument();
    expect(window.sessionStorage.getItem("blog-admin-draft:existing")).toBeNull();
  });

  it("ignores a stored draft that matches the saved post", async () => {
    const post = createMockPost({ slug: "same", title: "Same", summary: "", content: "Body" });
    api.posts = [post];
    window.sessionStorage.setItem(
      "blog-admin-draft:same",
      JSON.stringify({
        title: "Same",
        slug: "same",
        summary: "",
        content: "Body",
        photos: [],
        published: true,
      })
    );
    renderAt("/admin/edit/same");

    await waitFor(() => expect(screen.getByLabelText(/^title/i)).toHaveValue("Same"));
    expect(screen.queryByText("Restored unsaved changes")).not.toBeInTheDocument();
    expect(window.sessionStorage.getItem("blog-admin-draft:same")).toBeNull();
  });

  it("clears the draft after a successful save and after creating a post", async () => {
    api.posts = [createMockPost({ slug: "saved", title: "Keep it" })];
    const { unmount } = renderAt("/admin/edit/saved");
    await waitFor(() => expect(screen.getByLabelText(/^title/i)).toHaveValue("Keep it"));
    await userEvent.type(screen.getByLabelText(/^content/i), " more");
    expect(window.sessionStorage.getItem("blog-admin-draft:saved")).not.toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /^save/i }));
    expect(await screen.findByText(/^Saved$/)).toBeInTheDocument();
    expect(window.sessionStorage.getItem("blog-admin-draft:saved")).toBeNull();
    unmount();

    renderAt("/admin/new");
    await userEvent.type(await waitForEditor(), "Brand New");
    expect(window.sessionStorage.getItem(NEW_DRAFT_KEY)).not.toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /^save/i }));
    expect(await screen.findByRole("heading", { name: /edit post/i })).toBeInTheDocument();
    expect(window.sessionStorage.getItem(NEW_DRAFT_KEY)).toBeNull();
    expect(window.sessionStorage.getItem("blog-admin-draft:brand-new")).toBeNull();
  });
});

describe("AdminEditor 503 while saving", () => {
  it("shows a retryable inline error and stays signed in", async () => {
    api.posts = [createMockPost({ slug: "busy", title: "Busy" })];
    renderAt("/admin/edit/busy");
    await waitFor(() => expect(screen.getByLabelText(/^title/i)).toHaveValue("Busy"));
    await userEvent.type(screen.getByLabelText(/^content/i), " edit");

    let first = true;
    server.use(
      http.put("*/admin/posts/:slug", () => {
        if (first) {
          first = false;
          return json({ error: "sign-in is temporarily unavailable" }, { status: 503 });
        }
        return undefined;
      })
    );
    await userEvent.click(screen.getByRole("button", { name: /^save/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "sign-in is temporarily unavailable"
    );
    expect(screen.queryByRole("button", { name: /sign in/i })).not.toBeInTheDocument();
    expect(screen.getByLabelText(/^content/i)).toHaveValue("Hello world edit");

    await userEvent.click(screen.getByRole("button", { name: /^save/i }));
    expect(await screen.findByText(/^Saved$/)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("AdminEditor photos appear once", () => {
  it("explains next to Insert that gallery photos already show at the top of the post", async () => {
    api.posts = [
      createMockPost({
        slug: "trip",
        title: "Trip",
        photos: [createMockPhoto({ src: "https://photos.example.com/one.jpg", caption: "One" })],
      }),
    ];
    renderAt("/admin/edit/trip");
    await waitFor(() => expect(screen.getByLabelText(/^title/i)).toHaveValue("Trip"));

    expect(
      screen.getByRole("button", { name: /insert photo 1/i })
    ).toHaveAccessibleDescription(/gallery photos already appear at the top of the post/i);
  });
});

describe("AdminEditor live preview", () => {
  it("renders the post as readers see it: title, date, gallery with captions, and body", async () => {
    api.posts = [
      createMockPost({
        slug: "trip",
        title: "Trip",
        content: "Intro",
        createdAt: "2026-03-02T00:00:00Z",
        photos: [createMockPhoto({ src: "https://photos.example.com/one.jpg", caption: "Beach" })],
      }),
    ];
    renderAt("/admin/edit/trip");
    await waitFor(() => expect(screen.getByLabelText(/^title/i)).toHaveValue("Trip"));

    const preview = screen.getByRole("region", { name: /preview/i });
    expect(within(preview).getByRole("heading", { level: 1, name: "Trip" })).toBeInTheDocument();
    expect(within(preview).getByText("March 2, 2026")).toBeInTheDocument();
    expect(within(preview).getByRole("img", { name: "Beach" })).toHaveAttribute(
      "src",
      "https://photos.example.com/one.jpg"
    );
    expect(within(preview).getByText("Intro")).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText(/caption for photo 1/i), " day");
    expect(within(preview).getByRole("img", { name: "Beach day" })).toBeInTheDocument();

    // Opening a preview photo shows the lightbox and does not save.
    await userEvent.click(within(preview).getByRole("button", { name: /view photo: beach day/i }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(api.updateBodies).toHaveLength(0);
  });
});

describe("AdminEditor error region", () => {
  it("shows one error at a time and clears it when the next action starts", async () => {
    api.failUploads = true;
    renderAt("/admin/new");
    await waitForEditor();
    await userEvent.upload(screen.getByLabelText(/add photos/i), photoFile("beach.jpg", "image/jpeg"));
    expect(await screen.findByRole("alert")).toHaveTextContent(/S3 down/);

    // Saving without a title: the upload error is replaced by the save error.
    await userEvent.type(screen.getByLabelText(/^content/i), "Body");
    await userEvent.click(screen.getByRole("button", { name: /^save/i }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("title is required"));
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.queryByText(/S3 down/)).not.toBeInTheDocument();

    // Starting an upload clears the save error.
    api.failUploads = false;
    await userEvent.upload(screen.getByLabelText(/add photos/i), photoFile("ok.jpg", "image/jpeg"));
    await screen.findByRole("list", { name: /photos/i });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("explains an unreachable server in plain words", async () => {
    api.posts = [createMockPost({ slug: "offline", title: "Offline" })];
    renderAt("/admin/edit/offline");
    await waitFor(() => expect(screen.getByLabelText(/^title/i)).toHaveValue("Offline"));
    server.use(http.put("*/admin/posts/:slug", () => HttpResponse.error()));

    await userEvent.click(screen.getByRole("button", { name: /^save/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Can't reach the server. Check your connection and try again."
    );
  });
});

describe("AdminEditor slug errors", () => {
  it("marks, focuses and scrolls to the slug field, with the message next to it", async () => {
    api.posts = [createMockPost({ slug: "taken", title: "Taken" })];
    renderAt("/admin/new");
    await userEvent.type(await waitForEditor(), "Taken");
    const slug = screen.getByLabelText(/^slug/i);
    expect(slug).not.toHaveAttribute("aria-invalid", "true");

    await userEvent.click(screen.getByRole("button", { name: /^save/i }));

    await waitFor(() => expect(slug).toHaveAttribute("aria-invalid", "true"));
    expect(slug).toHaveFocus();
    expect(scrollIntoView).toHaveBeenCalled();
    expect(slug).toHaveAccessibleDescription(/slug already exists: taken/);

    // Editing the slug clears the invalid state.
    await userEvent.type(slug, "-2");
    expect(slug).not.toHaveAttribute("aria-invalid", "true");
  });
});

describe("AdminEditor insert focus", () => {
  it("returns focus to the content with the caret after the inserted photo", async () => {
    api.posts = [
      createMockPost({
        slug: "trip",
        title: "Trip",
        content: "Intro",
        photos: [createMockPhoto({ src: "https://photos.example.com/one.jpg", caption: "One" })],
      }),
    ];
    renderAt("/admin/edit/trip");
    await waitFor(() => expect(screen.getByLabelText(/^title/i)).toHaveValue("Trip"));

    await userEvent.click(screen.getByRole("button", { name: /insert photo 1/i }));

    const content = screen.getByLabelText(/^content/i) as HTMLTextAreaElement;
    const expected = "Intro\n\n![One](https://photos.example.com/one.jpg)";
    expect(content).toHaveValue(expected);
    expect(content).toHaveFocus();
    expect(content.selectionStart).toBe(expected.length);
    expect(content.selectionEnd).toBe(expected.length);
  });
});

describe("AdminEditor after creating", () => {
  it("says the post was created and links to it on the site once published", async () => {
    renderAt("/admin/new");
    await userEvent.type(await waitForEditor(), "Live Now");
    await userEvent.click(screen.getByLabelText(/^published/i));
    await userEvent.click(screen.getByRole("button", { name: /^save/i }));

    expect(await screen.findByText("Created \u2014 now editing")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /view on site/i })).toHaveAttribute(
      "href",
      "/blog/live-now"
    );
  });

  it("has no site link for a draft", async () => {
    renderAt("/admin/new");
    await userEvent.type(await waitForEditor(), "Still Draft");
    await userEvent.click(screen.getByRole("button", { name: /^save/i }));

    expect(await screen.findByText("Created \u2014 now editing")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /view on site/i })).not.toBeInTheDocument();
  });
});

describe("AdminEditor layout", () => {
  it("keeps Delete post away from Save and Open preview", async () => {
    api.posts = [createMockPost({ slug: "layout", title: "Layout" })];
    renderAt("/admin/edit/layout");
    await waitFor(() => expect(screen.getByLabelText(/^title/i)).toHaveValue("Layout"));

    const save = screen.getByRole("button", { name: /^save/i });
    const del = screen.getByRole("button", { name: /delete post/i });
    expect(save.closest(".admin-editor__actions")).not.toBeNull();
    expect(del.closest(".admin-editor__actions")).toBeNull();
    expect(del.closest(".admin-editor__danger-zone")).not.toBeNull();
  });
});
