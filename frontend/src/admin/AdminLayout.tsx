import * as React from "react";
import { Link, useNavigate } from "react-router-dom";
import { AdminUser } from "../api/admin";
import { useAuth } from "../context/AuthContext";
import "./AdminShell.css";

export interface AdminLayoutProps {
  user: AdminUser;
  children?: React.ReactNode;
}

export const AdminLayout: React.FunctionComponent<AdminLayoutProps> = ({
  user,
  children,
}) => {
  const navigate = useNavigate();
  const { signOut } = useAuth();
  const [signingOut, setSigningOut] = React.useState(false);
  const [signOutError, setSignOutError] = React.useState<string | null>(null);

  const handleSignOut = async () => {
    setSigningOut(true);
    setSignOutError(null);
    try {
      await signOut();
    } catch (err) {
      setSignOutError((err as Error).message);
      setSigningOut(false);
      return;
    }
    // Leave the admin. If signOut started loading a WorkOS logout URL, that
    // full-page navigation wins and this SPA navigation is moot.
    navigate("/");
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
