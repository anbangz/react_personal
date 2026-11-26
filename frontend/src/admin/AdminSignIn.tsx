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
  /** True when an admin call got a 401 mid-session (not a first visit). */
  sessionExpired?: boolean;
}

export const AdminSignIn: React.FunctionComponent<AdminSignInProps> = ({
  sessionExpired = false,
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
          {sessionExpired && (
            <p className="admin-shell__notice" role="status">
              Your session expired. Sign in again — your unsaved changes are kept.
            </p>
          )}
          <p className="admin-sign-in__text">
            Sign in to write and manage blog posts.
          </p>
          <button
            className="button is-primary admin-sign-in__button"
            type="button"
            onClick={handleSignIn}
          >
            {errorCode === "forbidden" ? "Sign in with a different account" : "Sign in"}
          </button>
        </div>
      </div>
    </section>
  );
};
