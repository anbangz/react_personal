import * as React from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { AdminUser, getMe, subscribeUnauthorized } from "../api/admin";
import { AdminLayout } from "./AdminLayout";
import { AdminSignIn } from "./AdminSignIn";
import { apexRedirectUrl } from "./canonicalHost";
import { replaceTo } from "./navigate";
import { PostList } from "./PostList";
import { AdminEditor } from "./editor/AdminEditor";
import { AdminPreview } from "./preview/AdminPreview";
import "./AdminShell.css";

type AuthState =
  | { status: "loading" }
  // The session check failed (e.g. 503 or offline): unknown, not signed out.
  | { status: "unavailable"; message: string }
  | { status: "signedOut"; expired?: boolean }
  | { status: "signedIn"; user: AdminUser };

export const AdminRoutes = (): React.ReactElement => {
  // Computed once: on www every admin call would fail CORS, so go to the apex
  // before making any.
  const [apexUrl] = React.useState(() => apexRedirectUrl(window.location));
  const [auth, setAuth] = React.useState<AuthState>({ status: "loading" });
  const [checkToken, setCheckToken] = React.useState(0);

  React.useEffect(() => {
    if (apexUrl) replaceTo(apexUrl);
  }, [apexUrl]);

  React.useEffect(() => {
    if (apexUrl) return;
    let cancelled = false;
    setAuth({ status: "loading" });

    getMe()
      .then((user) => {
        if (cancelled) return;
        setAuth(user ? { status: "signedIn", user } : { status: "signedOut" });
      })
      .catch((err: Error) => {
        if (!cancelled) {
          setAuth({ status: "unavailable", message: err.message });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [apexUrl, checkToken]);

  // Any 401 from an admin call (expired or revoked session) returns to sign-in.
  // The editor keeps unsaved changes in sessionStorage across the round trip.
  React.useEffect(
    () => subscribeUnauthorized(() => setAuth({ status: "signedOut", expired: true })),
    []
  );

  const handleSignedOut = React.useCallback(() => {
    setAuth({ status: "signedOut" });
  }, []);

  const handleRetry = React.useCallback(() => {
    setCheckToken((token) => token + 1);
  }, []);

  if (apexUrl || auth.status === "loading") {
    return (
      <section className="section">
        <p className="container admin-status">
          {apexUrl ? "Redirecting..." : "Checking your session..."}
        </p>
      </section>
    );
  }

  if (auth.status === "unavailable") {
    return (
      <section className="section">
        <div className="container">
          <div className="admin-shell">
            <h1>Admin</h1>
            <hr />
            <div className="admin-shell__error" role="alert">
              <p>Couldn&apos;t check your session: {auth.message}</p>
              <button className="button is-small" type="button" onClick={handleRetry}>
                Retry
              </button>
            </div>
          </div>
        </div>
      </section>
    );
  }

  if (auth.status === "signedOut") {
    return <AdminSignIn sessionExpired={auth.expired} />;
  }

  return (
    <AdminLayout user={auth.user} onSignedOut={handleSignedOut}>
      <Routes>
        <Route index element={<PostList />} />
        <Route path="new" element={<AdminEditor />} />
        <Route path="edit/:slug" element={<AdminEditor />} />
        <Route path="preview/:slug" element={<AdminPreview />} />
        <Route path="*" element={<Navigate to="/admin" replace />} />
      </Routes>
    </AdminLayout>
  );
};

export default AdminRoutes;
