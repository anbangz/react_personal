import * as React from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { AdminLayout } from "./AdminLayout";
import { AdminSignIn } from "./AdminSignIn";
import { apexRedirectUrl } from "./canonicalHost";
import { replaceTo } from "./navigate";
import { PostList } from "./PostList";
import { AdminEditor } from "./editor/AdminEditor";
import { AdminPreview } from "./preview/AdminPreview";
import "./AdminShell.css";

export const AdminRoutes = (): React.ReactElement => {
  // Computed once: on www every admin call would fail CORS, so go to the apex
  // before making any.
  const [apexUrl] = React.useState(() => apexRedirectUrl(window.location));
  const { auth, recheck } = useAuth();

  React.useEffect(() => {
    if (apexUrl) replaceTo(apexUrl);
  }, [apexUrl]);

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
              <button className="button is-small" type="button" onClick={recheck}>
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
    <AdminLayout user={auth.user}>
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
