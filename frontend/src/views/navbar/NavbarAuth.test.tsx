import * as React from "react";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { server } from "../../mocks/server";
import { renderWithProviders } from "../../test-utils";
import { AUTH_HINT_KEY } from "../../context/AuthContext";
import { navigateTo } from "../../admin/navigate";
import * as canonicalHost from "../../admin/canonicalHost";
import { Navbar } from "./Navbar";

jest.mock("../../admin/navigate", () => ({ navigateTo: jest.fn(), replaceTo: jest.fn() }));

const mockNavigateTo = navigateTo as jest.MockedFunction<typeof navigateTo>;

const user = {
  id: "user_1",
  email: "anbang@example.com",
  firstName: "Anbang",
  lastName: "Zhang",
};

let meCalls = 0;

function serveMe(respond: () => Response | Promise<Response>) {
  server.use(
    http.get("*/auth/me", () => {
      meCalls += 1;
      return respond();
    })
  );
}

const signedIn = () => serveMe(() => HttpResponse.json(user));
const signedOut = () =>
  serveMe(() => HttpResponse.json({ error: "not signed in" }, { status: 401 }));

function hasSignedInBefore() {
  window.localStorage.setItem(AUTH_HINT_KEY, "1");
}

function renderNavbar(path = "/blog") {
  return renderWithProviders(<Navbar />, { routerProps: { initialEntries: [path] } });
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

beforeEach(() => {
  window.localStorage.clear();
  meCalls = 0;
});

describe("Navbar auth: signed in (R1)", () => {
  it("shows an Admin link to /admin and Sign out, and no Sign in  # R1", async () => {
    hasSignedInBefore();
    signedIn();
    renderNavbar();

    expect(await screen.findByRole("link", { name: "Admin" })).toHaveAttribute(
      "href",
      "/admin"
    );
    expect(screen.getByRole("button", { name: /sign out/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /sign in/i })).not.toBeInTheDocument();
  });
});

describe("Navbar auth: not signed in (R2, R3)", () => {
  it("a never-signed-in browser sees Sign in, no Admin, and makes no /auth/me request  # R2 R3", async () => {
    signedIn();
    renderNavbar();

    expect(await screen.findByRole("button", { name: /sign in/i })).toBeInTheDocument();
    await tick();
    expect(meCalls).toBe(0);
    expect(screen.queryByRole("link", { name: "Admin" })).not.toBeInTheDocument();
  });

  it("Sign in starts sign-in returning to the current page and sets the hint  # R2 R3", async () => {
    renderNavbar("/blog");

    await userEvent.click(await screen.findByRole("button", { name: /sign in/i }));

    expect(mockNavigateTo).toHaveBeenCalledWith(
      "http://localhost:8081/auth/login?returnTo=%2Fblog"
    );
    expect(window.localStorage.getItem(AUTH_HINT_KEY)).not.toBeNull();
  });

  it("a 401 for a browser with the hint shows Sign in and clears the hint  # R3", async () => {
    hasSignedInBefore();
    signedOut();
    renderNavbar();

    expect(await screen.findByRole("button", { name: /sign in/i })).toBeInTheDocument();
    expect(meCalls).toBe(1);
    expect(window.localStorage.getItem(AUTH_HINT_KEY)).toBeNull();
    expect(screen.queryByRole("link", { name: "Admin" })).not.toBeInTheDocument();
  });
});

describe("Navbar auth: sign out (R4)", () => {
  it("goes to the WorkOS logout URL  # R4", async () => {
    hasSignedInBefore();
    signedIn();
    server.use(
      http.post("*/auth/logout", () =>
        HttpResponse.json({ logoutUrl: "https://auth.example.com/logout?sid=1" })
      )
    );
    renderNavbar();

    await userEvent.click(await screen.findByRole("button", { name: /sign out/i }));

    await waitFor(() =>
      expect(mockNavigateTo).toHaveBeenCalledWith("https://auth.example.com/logout?sid=1")
    );
  });

  it("with no logout URL, switches the navbar to signed out  # R4", async () => {
    hasSignedInBefore();
    signedIn();
    server.use(http.post("*/auth/logout", () => HttpResponse.json({ logoutUrl: "" })));
    renderNavbar();

    await userEvent.click(await screen.findByRole("button", { name: /sign out/i }));

    expect(await screen.findByRole("button", { name: /sign in/i })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Admin" })).not.toBeInTheDocument();
    expect(window.localStorage.getItem(AUTH_HINT_KEY)).toBeNull();
    expect(mockNavigateTo).not.toHaveBeenCalled();
  });

  it("a failed sign-out shows an inline error and stays signed in  # R4", async () => {
    hasSignedInBefore();
    signedIn();
    server.use(
      http.post("*/auth/logout", () =>
        HttpResponse.json({ error: "boom" }, { status: 500 })
      )
    );
    renderNavbar();

    await userEvent.click(await screen.findByRole("button", { name: /sign out/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/sign out failed/i);
    expect(screen.getByRole("link", { name: "Admin" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /sign out/i })).toBeInTheDocument();
  });
});

describe("Navbar auth: sign-out failure note", () => {
  it("clears itself after a few seconds", async () => {
    hasSignedInBefore();
    signedIn();
    server.use(
      http.post("*/auth/logout", () => HttpResponse.json({ error: "boom" }, { status: 500 }))
    );
    jest.useFakeTimers();
    try {
      const clicker = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      renderNavbar();
      await clicker.click(await screen.findByRole("button", { name: /sign out/i }));
      expect(await screen.findByRole("alert")).toBeInTheDocument();

      act(() => {
        jest.advanceTimersByTime(5000);
      });

      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  });
});

describe("Navbar auth: loading and unavailable (R5)", () => {
  it("shows neither Sign in nor Admin while the check is pending  # R5", async () => {
    hasSignedInBefore();
    serveMe(async () => {
      await delay("infinite");
      return HttpResponse.json(user);
    });
    renderNavbar();

    await waitFor(() => expect(meCalls).toBe(1));
    expect(screen.queryByRole("button", { name: /sign in/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Admin" })).not.toBeInTheDocument();
  });

  it("shows neither Sign in nor Admin when sign-in is unavailable (503)  # R5", async () => {
    hasSignedInBefore();
    serveMe(() =>
      HttpResponse.json({ error: "sign-in is not configured" }, { status: 503 })
    );
    renderNavbar();

    await waitFor(() => expect(meCalls).toBe(1));
    await tick();
    expect(screen.queryByRole("button", { name: /sign in/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /sign out/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Admin" })).not.toBeInTheDocument();
  });

  it("shows neither Sign in nor Admin on a network error  # R5", async () => {
    hasSignedInBefore();
    serveMe(() => HttpResponse.error());
    renderNavbar();

    await waitFor(() => expect(meCalls).toBe(1));
    await tick();
    expect(screen.queryByRole("button", { name: /sign in/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Admin" })).not.toBeInTheDocument();
  });
});

describe("Navbar auth on www (R7)", () => {
  it("skips the session check and still shows Sign in  # R7", async () => {
    hasSignedInBefore();
    signedIn();
    const spy = jest
      .spyOn(canonicalHost, "apexRedirectUrl")
      .mockReturnValue("https://anbangz.me/blog");
    renderNavbar();

    expect(await screen.findByRole("button", { name: /sign in/i })).toBeInTheDocument();
    await tick();
    expect(meCalls).toBe(0);
    spy.mockRestore();
  });
});
