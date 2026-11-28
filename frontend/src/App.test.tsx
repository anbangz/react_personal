import * as React from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { server } from "./mocks/server";
import { renderWithProviders } from "./test-utils";
import { App, AppContent } from "./App";

describe("App routing", () => {
  it("renders homepage on /", () => {
    renderWithProviders(<AppContent />, {
      routerProps: { initialEntries: ["/"] },
    });
    expect(screen.getByText("Hi! I'm Anbang.")).toBeInTheDocument();
  });

  it("renders blog page on /blog", () => {
    renderWithProviders(<AppContent />, {
      routerProps: { initialEntries: ["/blog"] },
    });
    expect(screen.getByRole("heading", { name: "Blog" })).toBeInTheDocument();
  });

  it("renders blog post page on /blog/:slug", () => {
    renderWithProviders(<AppContent />, {
      routerProps: { initialEntries: ["/blog/test-post"] },
    });
    expect(screen.getByText(/loading/i)).toBeInTheDocument();
  });

  it("scrolls to hash target on homepage", async () => {
    const scrollIntoView = jest.fn();
    const mockElement = { scrollIntoView } as unknown as HTMLElement;
    jest.spyOn(document, "getElementById").mockReturnValue(mockElement);

    renderWithProviders(<AppContent />, {
      routerProps: { initialEntries: ["/#resume"] },
    });

    await waitFor(() => {
      expect(scrollIntoView).toHaveBeenCalled();
    });

    jest.restoreAllMocks();
  });

  it("renders the lazily loaded admin area on /admin", async () => {
    server.use(
      http.get("*/auth/me", () =>
        HttpResponse.json({ error: "unauthorized" }, { status: 401 })
      )
    );

    renderWithProviders(<AppContent />, {
      routerProps: { initialEntries: ["/admin"] },
    });

    // The navbar has its own Sign in, so look inside the page body.
    const body = within(document.querySelector(".app-layout__body") as HTMLElement);
    expect(
      await body.findByRole("button", { name: /sign in/i })
    ).toBeInTheDocument();
  });

  it("renders the full App wrapper", () => {
    render(<App />);
    expect(screen.getByText("Hi! I'm Anbang.")).toBeInTheDocument();
  });
});
