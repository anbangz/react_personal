import { http, HttpResponse } from "msw";
import { server } from "../mocks/server";
import { createMockPost } from "../mocks/factories";
import {
  ADMIN_PAGE_SIZE,
  AdminApiError,
  createPost,
  deletePost,
  getAdminPost,
  getMe,
  listAllPosts,
  loginUrl,
  logout,
  subscribeUnauthorized,
  updatePost,
  uploadPhoto,
} from "./admin";

const user = {
  id: "user_1",
  email: "anbang@example.com",
  firstName: "Anbang",
  lastName: "Zhang",
};

describe("getMe", () => {
  it("returns the signed-in user and sends cookies", async () => {
    let credentials: RequestCredentials | null = null;
    server.use(
      http.get("*/auth/me", ({ request }) => {
        credentials = request.credentials;
        return HttpResponse.json(user);
      })
    );

    await expect(getMe()).resolves.toEqual(user);
    expect(credentials).toBe("include");
  });

  it("returns null on 401", async () => {
    server.use(
      http.get("*/auth/me", () =>
        HttpResponse.json({ error: "unauthorized" }, { status: 401 })
      )
    );

    await expect(getMe()).resolves.toBeNull();
  });

  it("throws AdminApiError on other failures", async () => {
    server.use(
      http.get("*/auth/me", () =>
        HttpResponse.json({ error: "boom" }, { status: 500 })
      )
    );

    const err = await getMe().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AdminApiError);
    expect((err as AdminApiError).status).toBe(500);
    expect((err as AdminApiError).message).toBe("boom");
  });
});

describe("loginUrl", () => {
  it("points at the API login endpoint with an encoded returnTo", () => {
    expect(loginUrl("/admin/edit/my post")).toBe(
      "http://localhost:8081/auth/login?returnTo=%2Fadmin%2Fedit%2Fmy%20post"
    );
  });
});

describe("logout", () => {
  it("POSTs with cookies and returns the logout URL", async () => {
    let method = "";
    let credentials: RequestCredentials | null = null;
    server.use(
      http.post("*/auth/logout", ({ request }) => {
        method = request.method;
        credentials = request.credentials;
        return HttpResponse.json({ logoutUrl: "https://auth.example.com/logout" });
      })
    );

    await expect(logout()).resolves.toBe("https://auth.example.com/logout");
    expect(method).toBe("POST");
    expect(credentials).toBe("include");
  });

  it("returns an empty string when there was no session", async () => {
    server.use(
      http.post("*/auth/logout", () => HttpResponse.json({ logoutUrl: "" }))
    );

    await expect(logout()).resolves.toBe("");
  });
});

describe("listAllPosts", () => {
  it("requests the admin list with page and page size", async () => {
    let url: URL | null = null;
    let credentials: RequestCredentials | null = null;
    server.use(
      http.get("*/admin/posts", ({ request }) => {
        url = new URL(request.url);
        credentials = request.credentials;
        return HttpResponse.json({
          posts: [createMockPost({ published: false })],
          total: 1,
          page: 2,
          limit: ADMIN_PAGE_SIZE,
        });
      })
    );

    const result = await listAllPosts(2);
    expect(result.posts).toHaveLength(1);
    expect(url!.searchParams.get("page")).toBe("2");
    expect(url!.searchParams.get("limit")).toBe(String(ADMIN_PAGE_SIZE));
    expect(credentials).toBe("include");
  });

  it("throws AdminApiError with status 401 and notifies subscribers", async () => {
    server.use(
      http.get("*/admin/posts", () =>
        HttpResponse.json({ error: "unauthorized" }, { status: 401 })
      )
    );
    const listener = jest.fn();
    const unsubscribe = subscribeUnauthorized(listener);

    const err = await listAllPosts().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AdminApiError);
    expect((err as AdminApiError).status).toBe(401);
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    await listAllPosts().catch((): void => undefined);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("falls back to a generic message for non-JSON errors", async () => {
    server.use(
      http.get("*/admin/posts", () => new HttpResponse("nope", { status: 502 }))
    );

    await expect(listAllPosts()).rejects.toThrow("API error: 502");
  });
});

describe("post CRUD", () => {
  it("getAdminPost fetches a post (drafts included) by encoded slug", async () => {
    let path = "";
    server.use(
      http.get("*/admin/posts/:slug", ({ request, params }) => {
        path = new URL(request.url).pathname;
        return HttpResponse.json(
          createMockPost({ slug: params.slug as string, published: false })
        );
      })
    );

    const post = await getAdminPost("draft-one");
    expect(post.published).toBe(false);
    expect(path).toBe("/admin/posts/draft-one");
  });

  it("getAdminPost throws AdminApiError 404 for an unknown slug", async () => {
    server.use(
      http.get("*/admin/posts/:slug", () =>
        HttpResponse.json({ error: "post not found" }, { status: 404 })
      )
    );

    const err = await getAdminPost("missing").catch((e: unknown) => e);
    expect((err as AdminApiError).status).toBe(404);
    expect((err as AdminApiError).message).toBe("post not found");
  });

  it("createPost POSTs JSON and returns the created post", async () => {
    let body: unknown = null;
    let contentType: string | null = null;
    server.use(
      http.post("*/admin/posts", async ({ request }) => {
        body = await request.json();
        contentType = request.headers.get("Content-Type");
        return HttpResponse.json(createMockPost({ slug: "new-post" }), {
          status: 201,
        });
      })
    );

    const req = { slug: "new-post", title: "New", content: "x", published: false };
    const post = await createPost(req);
    expect(post.slug).toBe("new-post");
    expect(body).toEqual(req);
    expect(contentType).toBe("application/json");
  });

  it("updatePost PUTs JSON to the slug", async () => {
    let method = "";
    let body: unknown = null;
    server.use(
      http.put("*/admin/posts/:slug", async ({ request }) => {
        method = request.method;
        body = await request.json();
        return HttpResponse.json(createMockPost({ title: "Renamed" }));
      })
    );

    const post = await updatePost("test-post", { title: "Renamed" });
    expect(post.title).toBe("Renamed");
    expect(method).toBe("PUT");
    expect(body).toEqual({ title: "Renamed" });
  });

  it("deletePost resolves on 204", async () => {
    let called = false;
    server.use(
      http.delete("*/admin/posts/:slug", () => {
        called = true;
        return new HttpResponse(null, { status: 204 });
      })
    );

    await expect(deletePost("test-post")).resolves.toBeUndefined();
    expect(called).toBe(true);
  });
});

describe("uploadPhoto", () => {
  it("sends multipart field 'file' and returns the url", async () => {
    let fileName = "";
    server.use(
      http.post("*/admin/photos", async ({ request }) => {
        const form = await request.formData();
        const file = form.get("file");
        // jsdom's File and undici's File are different realms, so no instanceof.
        fileName =
          typeof file === "object" && file !== null && "name" in file
            ? String(file.name)
            : "";
        return HttpResponse.json(
          { url: "https://cdn.example.com/p.jpg" },
          { status: 201 }
        );
      })
    );

    const url = await uploadPhoto(new Blob(["abc"], { type: "image/jpeg" }), "p.jpg");
    expect(url).toBe("https://cdn.example.com/p.jpg");
    expect(fileName).toBe("p.jpg");
  });

  it("reports 413 as an AdminApiError", async () => {
    server.use(
      http.post("*/admin/photos", () =>
        HttpResponse.json({ message: "Request Entity Too Large" }, { status: 413 })
      )
    );

    const err = await uploadPhoto(new Blob(["abc"]), "big.jpg").catch(
      (e: unknown) => e
    );
    expect((err as AdminApiError).status).toBe(413);
  });
});

describe("network failures", () => {
  const offline = "Can't reach the server. Check your connection and try again.";

  it("admin calls report an unreachable server in plain words", async () => {
    server.use(http.get("*/admin/posts", () => HttpResponse.error()));

    const err = await listAllPosts().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AdminApiError);
    expect((err as AdminApiError).message).toBe(offline);
  });

  it("getMe reports an unreachable server in plain words", async () => {
    server.use(http.get("*/auth/me", () => HttpResponse.error()));

    await expect(getMe()).rejects.toThrow(offline);
  });
});

describe("503 sign-in service unavailable", () => {
  it("getMe throws (never resolves to signed out) with the server's message", async () => {
    server.use(
      http.get("*/auth/me", () =>
        HttpResponse.json({ error: "sign-in is temporarily unavailable" }, { status: 503 })
      )
    );

    const err = await getMe().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AdminApiError);
    expect((err as AdminApiError).status).toBe(503);
    expect((err as AdminApiError).message).toBe("sign-in is temporarily unavailable");
  });

  it("admin calls do not notify unauthorized listeners on 503", async () => {
    server.use(
      http.get("*/admin/posts", () =>
        HttpResponse.json({ error: "sign-in is temporarily unavailable" }, { status: 503 })
      )
    );
    const listener = jest.fn();
    const unsubscribe = subscribeUnauthorized(listener);

    await expect(listAllPosts()).rejects.toThrow("sign-in is temporarily unavailable");
    expect(listener).not.toHaveBeenCalled();
    unsubscribe();
  });
});
