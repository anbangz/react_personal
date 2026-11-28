import * as React from "react";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { server } from "./mocks/server";
import { renderWithProviders } from "./test-utils";
import { AUTH_HINT_KEY } from "./context/AuthContext";
import { AppContent } from "./App";

jest.mock("./admin/navigate", () => ({ navigateTo: jest.fn(), replaceTo: jest.fn() }));

const user = {
  id: "user_1",
  email: "anbang@example.com",
  firstName: "Anbang",
  lastName: "Zhang",
};

let meCalls = 0;

function serveMe(respond: () => Response) {
  server.use(
    http.get("*/auth/me", () => {
      meCalls += 1;
      return respond();
    })
  );
}

function renderApp(path: string) {
  renderWithProviders(<AppContent />, { routerProps: { initialEntries: [path] } });
  const nav = within(screen.getByRole("navigation"));
  const body = within(document.querySelector(".app-layout__body") as HTMLElement);
  return { nav, body };
}

beforeEach(() => {
  window.localStorage.clear();
  meCalls = 0;
});

describe("Navbar and admin page stay in sync (R6)", () => {
  it("signing out on the admin page switches the navbar to signed out  # R6", async () => {
    window.localStorage.setItem(AUTH_HINT_KEY, "1");
    serveMe(() => HttpResponse.json(user));
    server.use(
      http.get("*/admin/posts", () =>
        HttpResponse.json({ posts: [], total: 0, page: 1, limit: 20 })
      ),
      http.post("*/auth/logout", () => HttpResponse.json({ logoutUrl: "" }))
    );
    const { nav, body } = renderApp("/admin");

    expect(await nav.findByRole("link", { name: "Admin" })).toBeInTheDocument();
    await userEvent.click(await body.findByRole("button", { name: /sign out/i }));

    expect(await nav.findByRole("button", { name: /sign in/i })).toBeInTheDocument();
    expect(nav.queryByRole("link", { name: "Admin" })).not.toBeInTheDocument();
  });

  it("a 401 from an admin call switches the navbar to signed out  # R6", async () => {
    window.localStorage.setItem(AUTH_HINT_KEY, "1");
    serveMe(() => HttpResponse.json(user));
    server.use(
      http.get("*/admin/posts", () =>
        HttpResponse.json({ error: "invalid or expired session" }, { status: 401 })
      )
    );
    const { nav } = renderApp("/admin");

    await waitFor(() =>
      expect(nav.queryByRole("link", { name: "Admin" })).not.toBeInTheDocument()
    );
    expect(await nav.findByRole("button", { name: /sign in/i })).toBeInTheDocument();
    expect(meCalls).toBe(1);
  });
});

describe("/admin always checks the session (R3)", () => {
  it("a never-signed-in browser opening /admin checks the session once  # R3", async () => {
    serveMe(() => HttpResponse.json({ error: "not signed in" }, { status: 401 }));
    const { nav, body } = renderApp("/admin");

    expect(await body.findByRole("button", { name: /^sign in$/i })).toBeInTheDocument();
    expect(meCalls).toBe(1);
    expect(nav.getByRole("button", { name: /sign in/i })).toBeInTheDocument();
  });
});
