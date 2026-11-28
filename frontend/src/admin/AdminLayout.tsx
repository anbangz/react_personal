import * as React from "react";
import { Link, useNavigate } from "react-router-dom";
import { AdminUser, logout } from "../api/admin";
import { navigateTo } from "./navigate";
import "./AdminShell.css";

/** Only leave the SPA for a real web URL (never e.g. a `javascript:` URL). */
function isHttpUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
}

export interface AdminLayoutProps {
  user: AdminUser;
  onSignedOut: () => void;
  children?: React.ReactNode;
}

export const AdminLayout: React.FunctionComponent<AdminLayoutProps> = ({
  user,
  onSignedOut,
  children,
}) => {
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = React.useState(false);
  const [signOutError, setSignOutError] = React.useState<string | null>(null);

  const handleSignOut = async () => {
    setSigningOut(true);
    setSignOutError(null);
    let logoutUrl: string;
    try {
      logoutUrl = await logout();
    } catch (err) {
      setSignOutError((err as Error).message);
      setSigningOut(false);
      return;
    }
    if (isHttpUrl(logoutUrl)) {
      navigateTo(logoutUrl);
    } else {
      navigate("/");
    }
    onSignedOut();
  };

  const name = [user.firstName, user.lastName].filter(Boolean).join(" ") || user.email;

  return (
    <section className="section">
      <div className="container">
        <div className="admin-shell">
          <header className="admin-shell__header">
            <Link to="/admin" className="admin-shell__title">
              Admin
            </Link>
            <div className="admin-shell__account">
              <span className="admin-shell__user" title={user.email}>
                {name}
              </span>
              <button
                className="button is-small"
                type="button"
                onClick={handleSignOut}
                disabled={signingOut}
              >
                {signingOut ? "Signing out..." : "Sign out"}
              </button>
            </div>
          </header>
          {signOutError && (
            <p className="admin-shell__error" role="alert">
              Sign out failed: {signOutError}
            </p>
          )}
          <hr />
          {children}
        </div>
      </div>
    </section>
  );
};
