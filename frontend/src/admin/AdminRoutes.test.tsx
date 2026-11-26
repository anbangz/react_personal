import * as React from "react";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { Route, Routes } from "react-router-dom";
import { server } from "../mocks/server";
import { createMockPost } from "../mocks/factories";
import { renderWithProviders } from "../test-utils";
import { BlogPost } from "../blog/types";
import { AdminRoutes } from "./AdminRoutes";
import { navigateTo, replaceTo } from "./navigate";
import * as canonicalHost from "./canonicalHost";

jest.mock("./navigate", () => ({ navigateTo: jest.fn(), replaceTo: jest.fn() }));

const mockNavigateTo = navigateTo as jest.MockedFunction<typeof navigateTo>;
const mockReplaceTo = replaceTo as jest.MockedFunction<typeof replaceTo>;

beforeEach(() => {
  window.sessionStorage.clear();
});

const user = {
  id: "user_1",
  email: "anbang@example.com",
  firstName: "Anbang",
  lastName: "Zhang",
};

function signedIn() {
  server.use(http.get("*/auth/me", () => HttpResponse.json(user)));
}

function signedOut() {
  server.use(
    http.get("*/auth/me", () =>
      HttpResponse.json({ error: "unauthorized" }, { status: 401 })
    )
  );
}

function postsPage(posts: BlogPost[], total: number, page = 1) {
  return HttpResponse.json({ posts, total, page, limit: 20 });
}

function renderAdmin(path: string) {
  return renderWithProviders(
    <Routes>
      <Route path="/" element={<p>Home page</p>} />
      <Route path="/admin/*" element={<AdminRoutes />} />
    </Routes>,
    { routerProps: { initialEntries: [path] } }
  );
}

describe("AdminRoutes sign-in (R1)", () => {
  it("shows the sign-in screen when signed out", async () => {
    signedOut();
    renderAdmin("/admin");

    expect(
      await screen.findByRole("button", { name: /sign in/i })
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /new post/i })).not.toBeInTheDocument();
  });

  it("sign-in navigates to the API login URL with returnTo set to the current admin path", async () => {
    signedOut();
    renderAdmin("/admin/edit/hello-world");

    await userEvent.click(await screen.findByRole("button", { name: /sign in/i }));

    expect(mockNavigateTo).toHaveBeenCalledWith(
      "http://localhost:8081/auth/login?returnTo=%2Fadmin%2Fedit%2Fhello-world"
    );
  });

  it("shows a clear message for error=forbidden", async () => {
    signedOut();
    renderAdmin("/admin?error=forbidden");

    expect(await screen.findByRole("alert")).toHaveTextContent(/not allowed/i);
  });

  it("shows a clear message for error=auth_failed", async () => {
    signedOut();
    renderAdmin("/admin?error=auth_failed");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /sign-in didn.t complete/i
    );
  });

  it("returnTo drops the error query", async () => {
    signedOut();
    renderAdmin("/admin?error=forbidden");

    await userEvent.click(await screen.findByRole("button", { name: /sign in/i }));

    expect(mockNavigateTo).toHaveBeenCalledWith(
      "http://localhost:8081/auth/login?returnTo=%2Fadmin"
    );
  });
});

describe("AdminRoutes post list (R2, R5)", () => {
  it("lists every post with title, status, date, edit and preview links, and New post", async () => {
    signedIn();
    server.use(
      http.get("*/admin/posts", () =>
        postsPage(
          [
            createMockPost({
              slug: "draft-post",
              title: "Draft Post",
              published: false,
              createdAt: "2026-03-02T00:00:00Z",
              updatedAt: "2026-03-04T00:00:00Z",
            }),
            createMockPost({
              slug: "live-post",
              title: "Live Post",
              published: true,
              createdAt: "2026-01-15T00:00:00Z",
              updatedAt: "2026-01-15T00:00:00Z",
            }),
          ],
          2
        )
      )
    );
    renderAdmin("/admin");

    const draftRow = (await screen.findByText("Draft Post")).closest("li")!;
    const liveRow = screen.getByText("Live Post").closest("li")!;

    expect(within(draftRow).getByText("Draft")).toBeInTheDocument();
    expect(within(draftRow).getByText("March 2, 2026")).toBeInTheDocument();
    expect(within(draftRow).getByRole("link", { name: /edit/i })).toHaveAttribute(
      "href",
      "/admin/edit/draft-post"
    );
    expect(within(draftRow).getByRole("link", { name: /preview/i })).toHaveAttribute(
      "href",
      "/admin/preview/draft-post"
    );

    expect(within(liveRow).getByText("Published")).toBeInTheDocument();
    expect(within(liveRow).getByText("January 15, 2026")).toBeInTheDocument();

    expect(screen.getByRole("link", { name: /new post/i })).toHaveAttribute(
      "href",
      "/admin/new"
    );
  });

  it("paginates when there are more posts than a page", async () => {
    signedIn();
    const requestedPages: string[] = [];
    server.use(
      http.get("*/admin/posts", ({ request }) => {
        const page = new URL(request.url).searchParams.get("page") ?? "1";
        requestedPages.push(page);
        return postsPage(
          [createMockPost({ slug: `p${page}`, title: `Post on page ${page}` })],
          25,
          Number(page)
        );
      })
    );
    renderAdmin("/admin");

    expect(await screen.findByText("Post on page 1")).toBeInTheDocument();
    expect(screen.getByText("Page 1 of 2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /previous/i })).toBeDisabled();

    await userEvent.click(screen.getByRole("button", { name: /next/i }));

    expect(await screen.findByText("Post on page 2")).toBeInTheDocument();
    expect(screen.getByText("Page 2 of 2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /next/i })).toBeDisabled();
    expect(requestedPages).toEqual(["1", "2"]);
  });

  it("does not show the previous page's posts while the next page loads", async () => {
    signedIn();
    let releasePage2: () => void = () => undefined;
    const page2Gate = new Promise<void>((resolve) => {
      releasePage2 = resolve;
    });
    server.use(
      http.get("*/admin/posts", async ({ request }) => {
        const page = new URL(request.url).searchParams.get("page") ?? "1";
        if (page === "2") await page2Gate;
        return postsPage(
          [createMockPost({ slug: `p${page}`, title: `Post on page ${page}` })],
          25,
          Number(page)
        );
      })
    );
    renderAdmin("/admin");

    await userEvent.click(await screen.findByRole("button", { name: /next/i }));

    expect(screen.queryByText("Post on page 1")).not.toBeInTheDocument();
    expect(screen.getByText(/loading/i)).toBeInTheDocument();
    releasePage2();
    expect(await screen.findByText("Post on page 2")).toBeInTheDocument();
  });

  it("shows an empty state when there are no posts", async () => {
    signedIn();
    server.use(http.get("*/admin/posts", () => postsPage([], 0)));
    renderAdmin("/admin");

    expect(await screen.findByText(/no posts yet/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /new post/i })).toBeInTheDocument();
  });

  it("shows a list failure with Retry (R5)", async () => {
    signedIn();
    let calls = 0;
    server.use(
      http.get("*/admin/posts", (): Response => {
        calls += 1;
        if (calls === 1) {
          return HttpResponse.json({ error: "database down" }, { status: 500 });
        }
        return postsPage([createMockPost({ title: "Recovered" })], 1);
      })
    );
    renderAdmin("/admin");

    expect(await screen.findByText(/database down/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /retry/i }));
    expect(await screen.findByText("Recovered")).toBeInTheDocument();
  });
});

describe("AdminRoutes sign out (R3)", () => {
  it("calls logout and navigates to the returned logout URL", async () => {
    signedIn();
    server.use(
      http.get("*/admin/posts", () => postsPage([], 0)),
      http.post("*/auth/logout", () =>
        HttpResponse.json({ logoutUrl: "https://auth.example.com/logout?sid=1" })
      )
    );
    renderAdmin("/admin");

    await userEvent.click(await screen.findByRole("button", { name: /sign out/i }));

    await waitFor(() =>
      expect(mockNavigateTo).toHaveBeenCalledWith(
        "https://auth.example.com/logout?sid=1"
      )
    );
  });

  it("goes home when the logout URL is empty, and /admin then shows sign-in", async () => {
    let session = true;
    server.use(
      http.get("*/auth/me", (): Response =>
        session
          ? HttpResponse.json(user)
          : HttpResponse.json({ error: "unauthorized" }, { status: 401 })
      ),
      http.get("*/admin/posts", () => postsPage([], 0)),
      http.post("*/auth/logout", () => {
        session = false;
        return HttpResponse.json({ logoutUrl: "" });
      })
    );
    const { unmount } = renderAdmin("/admin");

    await userEvent.click(await screen.findByRole("button", { name: /sign out/i }));

    expect(await screen.findByText("Home page")).toBeInTheDocument();
    expect(mockNavigateTo).not.toHaveBeenCalled();
    unmount();

    renderAdmin("/admin");
    expect(
      await screen.findByRole("button", { name: /sign in/i })
    ).toBeInTheDocument();
  });
});

describe("AdminRoutes sign out safety", () => {
  it("never navigates to a non-http logout URL", async () => {
    signedIn();
    server.use(
      http.get("*/admin/posts", () => postsPage([], 0)),
      http.post("*/auth/logout", () =>
        HttpResponse.json({ logoutUrl: "javascript:alert(1)" })
      )
    );
    renderAdmin("/admin");

    await userEvent.click(await screen.findByRole("button", { name: /sign out/i }));

    expect(await screen.findByText("Home page")).toBeInTheDocument();
    expect(mockNavigateTo).not.toHaveBeenCalled();
  });
});

describe("AdminRoutes 401 handling (R4)", () => {
  it("returns to the sign-in screen when an admin call gets 401", async () => {
    signedIn();
    server.use(
      http.get("*/admin/posts", () =>
        HttpResponse.json({ error: "unauthorized" }, { status: 401 })
      )
    );
    renderAdmin("/admin");

    expect(
      await screen.findByRole("button", { name: /sign in/i })
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /sign out/i })).not.toBeInTheDocument();
  });
});

describe("AdminRoutes editor and preview stubs", () => {
  it("routes /admin/new, /admin/edit/:slug and /admin/preview/:slug", async () => {
    signedIn();
    const { unmount } = renderAdmin("/admin/new");
    expect(await screen.findByRole("heading", { name: /new post/i })).toBeInTheDocument();
    unmount();

    renderAdmin("/admin/edit/my-slug");
    expect(await screen.findByText(/my-slug/)).toBeInTheDocument();
  });

  it("routes /admin/preview/:slug", async () => {
    signedIn();
    renderAdmin("/admin/preview/my-slug");
    expect(await screen.findByRole("heading", { name: /preview/i })).toBeInTheDocument();
    expect(screen.getByText(/my-slug/)).toBeInTheDocument();
  });
});

describe("AdminRoutes session expiry", () => {
  it("explains an expired session (401 mid-use) and that unsaved changes are kept", async () => {
    signedIn();
    server.use(
      http.get("*/admin/posts", () =>
        HttpResponse.json({ error: "unauthorized" }, { status: 401 })
      )
    );
    renderAdmin("/admin");

    expect(
      await screen.findByText(
        "Your session expired. Sign in again \u2014 your unsaved changes are kept."
      )
    ).toBeInTheDocument();
  });

  it("does not talk about an expired session on a first visit", async () => {
    signedOut();
    renderAdmin("/admin");

    await screen.findByRole("button", { name: /sign in/i });
    expect(screen.queryByText(/session expired/i)).not.toBeInTheDocument();
  });
});

describe("AdminRoutes sign-in service unavailable (503)", () => {
  it("shows a retryable error, not the signed-out screen, then recovers on Retry", async () => {
    let calls = 0;
    server.use(
      http.get("*/auth/me", (): Response => {
        calls += 1;
        return calls === 1
          ? HttpResponse.json({ error: "sign-in is temporarily unavailable" }, { status: 503 })
          : HttpResponse.json(user);
      }),
      http.get("*/admin/posts", () => postsPage([], 0))
    );
    renderAdmin("/admin");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /sign-in is temporarily unavailable/
    );
    expect(screen.queryByRole("button", { name: /sign in/i })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /retry/i }));
    expect(await screen.findByRole("button", { name: /sign out/i })).toBeInTheDocument();
  });

  it("an admin call that gets 503 stays signed in with an inline error", async () => {
    signedIn();
    server.use(
      http.get("*/admin/posts", () =>
        HttpResponse.json({ error: "sign-in is temporarily unavailable" }, { status: 503 })
      )
    );
    renderAdmin("/admin");

    expect(await screen.findByText(/sign-in is temporarily unavailable/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /sign out/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /retry/i })).toBeInTheDocument();
  });
});

describe("AdminRoutes sign-in button", () => {
  it("is the primary button", async () => {
    signedOut();
    renderAdmin("/admin");

    const button = await screen.findByRole("button", { name: "Sign in" });
    expect(button).toHaveClass("button", "is-primary");
  });

  it("offers a different account after error=forbidden", async () => {
    signedOut();
    renderAdmin("/admin?error=forbidden");

    expect(
      await screen.findByRole("button", { name: "Sign in with a different account" })
    ).toHaveClass("is-primary");
  });
});

describe("AdminRoutes on www", () => {
  it("redirects www.anbangz.me to the apex before any API call", async () => {
    let meCalls = 0;
    server.use(
      http.get("*/auth/me", () => {
        meCalls += 1;
        return HttpResponse.json(user);
      })
    );
    const spy = jest
      .spyOn(canonicalHost, "apexRedirectUrl")
      .mockReturnValue("https://anbangz.me/admin/new");
    renderAdmin("/admin/new");

    expect(mockReplaceTo).toHaveBeenCalledWith("https://anbangz.me/admin/new");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(meCalls).toBe(0);
    spy.mockRestore();
  });
});
