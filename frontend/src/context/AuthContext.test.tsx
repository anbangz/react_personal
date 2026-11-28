import * as React from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { Link, MemoryRouter } from "react-router-dom";
import { server } from "../mocks/server";
import { AUTH_HINT_KEY, AuthProvider, useAuth } from "./AuthContext";
import { navigateTo, replaceTo } from "../admin/navigate";
import * as canonicalHost from "../admin/canonicalHost";

jest.mock("../admin/navigate", () => ({ navigateTo: jest.fn(), replaceTo: jest.fn() }));

const mockNavigateTo = navigateTo as jest.MockedFunction<typeof navigateTo>;
const mockReplaceTo = replaceTo as jest.MockedFunction<typeof replaceTo>;

const user = { id: "user_1", email: "a@example.com", firstName: "A", lastName: "Z" };

let meCalls = 0;

function serveMe(respond: () => Response) {
  server.use(
    http.get("*/auth/me", () => {
      meCalls += 1;
      return respond();
    })
  );
}

const Probe = () => {
  const { auth, recheck } = useAuth();
  return (
    <>
      <p data-testid="status">{auth.status}</p>
      <button type="button" onClick={recheck}>
        recheck
      </button>
      <Link to="/admin">to admin</Link>
    </>
  );
};

function renderProbe(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <Probe />
      </AuthProvider>
    </MemoryRouter>
  );
}

beforeEach(() => {
  window.localStorage.clear();
  meCalls = 0;
});

describe("AuthProvider", () => {
  it("remembers a successful check so later public visits check too", async () => {
    serveMe(() => HttpResponse.json(user));
    renderProbe("/admin");

    expect(await screen.findByText("signedIn")).toBeInTheDocument();
    expect(window.localStorage.getItem(AUTH_HINT_KEY)).not.toBeNull();
  });

  it("is signed out without a request on public pages, then checks on reaching /admin", async () => {
    serveMe(() => HttpResponse.json(user));
    renderProbe("/blog");

    expect(screen.getByTestId("status")).toHaveTextContent("signedOut");
    await userEvent.click(screen.getByRole("link", { name: "to admin" }));

    expect(await screen.findByText("signedIn")).toBeInTheDocument();
    expect(meCalls).toBe(1);
  });

  it("recheck recovers from an unavailable check", async () => {
    let fail = true;
    serveMe(() =>
      fail
        ? HttpResponse.json({ error: "unavailable" }, { status: 503 })
        : HttpResponse.json(user)
    );
    renderProbe("/admin");

    expect(await screen.findByText("unavailable")).toBeInTheDocument();
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "recheck" }));

    expect(await screen.findByText("signedIn")).toBeInTheDocument();
    expect(meCalls).toBe(2);
  });

  it("on www, signIn sends the browser to the same page on the apex with ?signin=1", () => {
    const spy = jest
      .spyOn(canonicalHost, "apexRedirectUrl")
      .mockImplementation((loc) => `https://anbangz.me${loc.pathname}${loc.search}${loc.hash}`);
    const SignInProbe = () => {
      const { signIn } = useAuth();
      return (
        <button type="button" onClick={() => signIn("/blog")}>
          sign in
        </button>
      );
    };
    render(
      <MemoryRouter initialEntries={["/blog"]}>
        <AuthProvider>
          <SignInProbe />
        </AuthProvider>
      </MemoryRouter>
    );

    screen.getByRole("button", { name: "sign in" }).click();

    expect(mockNavigateTo).toHaveBeenCalledWith("https://anbangz.me/blog?signin=1");
    expect(window.localStorage.getItem(AUTH_HINT_KEY)).toBeNull();
    spy.mockRestore();
  });

  it("on the apex, ?signin=1 starts sign-in for that page, replacing its history entry, and stores the hint", () => {
    renderProbe("/blog?signin=1");

    // Replaced, so Back from WorkOS doesn't land on ?signin=1 and restart sign-in.
    expect(mockReplaceTo).toHaveBeenCalledWith(
      "http://localhost:8081/auth/login?returnTo=%2Fblog"
    );
    expect(mockNavigateTo).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(AUTH_HINT_KEY)).not.toBeNull();
  });

  it("useAuth throws outside an AuthProvider", () => {
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    expect(() => render(<Probe />)).toThrow(/AuthProvider/);
    spy.mockRestore();
  });
});
