import * as React from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { AdminUser, getMe, subscribeUnauthorized } from "../api/admin";
import { AdminLayout } from "./AdminLayout";
import { AdminSignIn } from "./AdminSignIn";
import { PostList } from "./PostList";
import { AdminEditor } from "./editor/AdminEditor";
import { AdminPreview } from "./preview/AdminPreview";
import "./AdminShell.css";

type AuthState =
  | { status: "loading" }
  | { status: "signedOut"; sessionError?: string }
  | { status: "signedIn"; user: AdminUser };

export const AdminRoutes = (): React.ReactElement => {
  const [auth, setAuth] = React.useState<AuthState>({ status: "loading" });
  const [checkToken, setCheckToken] = React.useState(0);

  React.useEffect(() => {
    let cancelled = false;
    setAuth({ status: "loading" });

    getMe()
      .then((user) => {
        if (cancelled) return;
        setAuth(user ? { status: "signedIn", user } : { status: "signedOut" });
      })
      .catch((err: Error) => {
        if (!cancelled) {
          setAuth({ status: "signedOut", sessionError: err.message });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [checkToken]);

  // Any 401 from an admin call (expired or revoked session) returns to sign-in.
  React.useEffect(
    () => subscribeUnauthorized(() => setAuth({ status: "signedOut" })),
    []
  );

  const handleSignedOut = React.useCallback(() => {
    setAuth({ status: "signedOut" });
  }, []);

  const handleRetry = React.useCallback(() => {
    setCheckToken((token) => token + 1);
  }, []);

  if (auth.status === "loading") {
    return (
      <section className="section">
        <p className="container admin-status">Checking your session...</p>
      </section>
    );
  }

  if (auth.status === "signedOut") {
    return <AdminSignIn sessionError={auth.sessionError} onRetry={handleRetry} />;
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
