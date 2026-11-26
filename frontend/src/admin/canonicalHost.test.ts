import { apexRedirectUrl } from "./canonicalHost";

function loc(hostname: string, pathname = "/admin", search = "", hash = "") {
  return { hostname, pathname, search, hash };
}

describe("apexRedirectUrl", () => {
  it("sends www.anbangz.me to the same path on the apex domain", () => {
    expect(apexRedirectUrl(loc("www.anbangz.me", "/admin/edit/trip", "?error=forbidden", "#x"))).toBe(
      "https://anbangz.me/admin/edit/trip?error=forbidden#x"
    );
  });

  it.each(["anbangz.me", "localhost", "127.0.0.1", "www.example.com"])(
    "leaves %s alone",
    (hostname) => {
      expect(apexRedirectUrl(loc(hostname))).toBeNull();
    }
  );
});
