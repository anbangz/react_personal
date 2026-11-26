import * as React from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { loginUrl } from "../api/admin";
import { navigateTo } from "./navigate";
import "./AdminShell.css";

const AUTH_ERRORS: Record<string, string> = {
  forbidden:
    "That account is not allowed to manage this site. Sign in with an admin account.",
  auth_failed: "Sign-in didn't complete. Please try again.",
};

export interface AdminSignInProps {
  /** Set when the session check itself failed (e.g. the API is unreachable). */
  sessionError?: string;
  onRetry?: () => void;
}

export const AdminSignIn: React.FunctionComponent<AdminSignInProps> = ({
  sessionError,
  onRetry,
}) => {
  const { pathname } = useLocation();
  const [searchParams] = useSearchParams();
  const errorCode = searchParams.get("error");
  const authError = errorCode ? AUTH_ERRORS[errorCode] ?? "Sign-in failed. Please try again." : null;

  const handleSignIn = () => {
    navigateTo(loginUrl(pathname));
  };

  return (
    <section className="section">
      <div className="container">
        <div className="admin-shell admin-sign-in">
          <h1>Admin</h1>
          <hr />
          {authError && (
            <p className="admin-shell__error" role="alert">
              {authError}
            </p>
          )}
          {sessionError && (
            <div className="admin-shell__error" role="alert">
              <p>Couldn't check your session: {sessionError}</p>
              {onRetry && (
                <button className="button is-small" type="button" onClick={onRetry}>
                  Retry
                </button>
              )}
            </div>
          )}
          <p className="admin-sign-in__text">
            Sign in to write and manage blog posts.
          </p>
          <button className="button admin-sign-in__button" type="button" onClick={handleSignIn}>
            Sign in
          </button>
        </div>
      </div>
    </section>
  );
};
