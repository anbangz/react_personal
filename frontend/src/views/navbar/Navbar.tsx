import * as React from "react";
import { Link, NavLink, useLocation } from "react-router-dom";

import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faGithub,
  faInstagram,
  faLinkedin
} from "@fortawesome/free-brands-svg-icons";
import {
  faCircleUser,
  faMoon,
  faRightFromBracket,
  faSun
} from "@fortawesome/free-solid-svg-icons";

import { useAuth } from "../../context/AuthContext";
import { useTheme } from "../../context/ThemeContext";
import { SecretBearRunModal } from "../../components/secret-bear-run/SecretBearRunModal";
import BearImg from "../../static/images/bear.png";

import "./Navbar.css";

// Must match theme-icon-swap animation duration in Navbar.css (0.4s)
const SWAP_DELAY = 180;

const SIGN_OUT_ERROR_MS = 5000;

export const Navbar = () => {
  const [isMenuActive, setIsMenuActive] = React.useState(false);
  const [isAnimating, setIsAnimating] = React.useState(false);
  const { theme, toggleTheme } = useTheme();
  const swapTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const location = useLocation();
  const { auth, signIn, signOut } = useAuth();
  const [isSigningOut, setIsSigningOut] = React.useState(false);
  const [signOutFailed, setSignOutFailed] = React.useState(false);

  const [isSecretBearRunOpen, setIsSecretBearRunOpen] = React.useState(false);
  const secretTriggerButtonRef = React.useRef<HTMLButtonElement | null>(null);
  const handleCloseSecretBearRun = React.useCallback(() => {
    setIsSecretBearRunOpen(false);
  }, []);

  React.useEffect(() => {
    return () => { if (swapTimer.current) clearTimeout(swapTimer.current); };
  }, []);

  React.useEffect(() => {
    setIsMenuActive(false);
  }, [location.pathname, location.hash]);

  const handleToggle = React.useCallback(() => {
    if (isAnimating) return;
    setIsAnimating(true);
    swapTimer.current = setTimeout(() => toggleTheme(), SWAP_DELAY);
  }, [isAnimating, toggleTheme]);

  const handleAnimationEnd = React.useCallback(() => {
    setIsAnimating(false);
  }, []);

  // The failure note clears itself; the next click also clears it.
  React.useEffect(() => {
    if (!signOutFailed) return;
    const timer = setTimeout(() => setSignOutFailed(false), SIGN_OUT_ERROR_MS);
    return () => clearTimeout(timer);
  }, [signOutFailed]);

  const handleSignIn = React.useCallback(() => {
    signIn(location.pathname);
  }, [signIn, location.pathname]);

  const handleSignOut = React.useCallback(async () => {
    setIsSigningOut(true);
    setSignOutFailed(false);
    try {
      await signOut();
    } catch {
      setSignOutFailed(true);
    } finally {
      setIsSigningOut(false);
    }
  }, [signOut]);

  return (
    <>
      <nav className="site-nav">
        <div className="site-nav__brand">
          <Link className="site-nav__item" to="/">
            <b>Anbang Zhang</b>
          </Link>
          <button
            type="button"
            className={`site-nav__toggle ${isMenuActive ? "is-open" : ""}`}
            aria-label={isMenuActive ? "Close menu" : "Open menu"}
            aria-expanded={isMenuActive}
            aria-controls="site-nav-menu"
            onClick={() => setIsMenuActive(!isMenuActive)}
          >
            {/* Required for Hamburger menu */}
            <span aria-hidden="true"></span>
            <span aria-hidden="true"></span>
            <span aria-hidden="true"></span>
          </button>
        </div>
        <div id="site-nav-menu" className={`site-nav__menu ${isMenuActive ? "is-open" : ""}`}>
          <div className="site-nav__start">
            <NavLink
              className={({ isActive }) => `site-nav__item${isActive ? " active" : ""}`}
              to="/blog"
            >
              Blog
            </NavLink>
            <NavLink
              className={({ isActive }) => `site-nav__item${isActive ? " active" : ""}`}
              to="/status"
            >
              Status
            </NavLink>
            {auth.status === "signedIn" && (
              <NavLink
                className={({ isActive }) => `site-nav__item${isActive ? " active" : ""}`}
                to="/admin"
              >
                Admin
              </NavLink>
            )}
          </div>
          <div className="site-nav__end">
            <button
              ref={secretTriggerButtonRef}
              type="button"
              className="site-nav__item bear-game-trigger"
              aria-label="Open the hidden bear game"
              onClick={() => setIsSecretBearRunOpen(true)}
            >
              <img
                className="bear-game-trigger__icon"
                src={BearImg}
                alt=""
                aria-hidden="true"
              />
            </button>
            <a
              className="site-nav__item"
              href="https://www.instagram.com/anbangz/"
              target="_blank"
              rel="noopener noreferrer"
            >
              <FontAwesomeIcon icon={faInstagram} size="2x" />
            </a>
            <a
              className="site-nav__item"
              href="https://github.com/anbangz"
              target="_blank"
              rel="noopener noreferrer"
            >
              <FontAwesomeIcon icon={faGithub} size="2x" />
            </a>
            <a
              className="site-nav__item"
              href="https://www.linkedin.com/in/anbang-zhang-1141b18b/"
              target="_blank"
              rel="noopener noreferrer"
            >
              <FontAwesomeIcon icon={faLinkedin} size="2x" />
            </a>
            <button
              className="site-nav__item theme-toggle"
              onClick={handleToggle}
              aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            >
              <span
                className={`theme-toggle__icon${isAnimating ? " theme-toggle__icon--animating" : ""}`}
                onAnimationEnd={handleAnimationEnd}
              >
                <FontAwesomeIcon icon={theme === "dark" ? faSun : faMoon} size="2x" />
              </span>
            </button>
            {(auth.status === "loading" || auth.status === "unavailable") && (
              // Holds the auth control's place so the icons never jump.
              <span
                className="site-nav__item auth-control auth-control--placeholder"
                aria-hidden="true"
              >
                <FontAwesomeIcon icon={faCircleUser} size="2x" />
              </span>
            )}
            {auth.status === "signedOut" && (
              <button
                type="button"
                className="site-nav__item auth-control"
                aria-label="Sign in"
                title="Sign in"
                onClick={handleSignIn}
              >
                <FontAwesomeIcon icon={faCircleUser} size="2x" />
              </button>
            )}
            {auth.status === "signedIn" && (
              <span className="auth-control__slot">
                <button
                  type="button"
                  className="site-nav__item auth-control"
                  aria-label="Sign out"
                  title={`Signed in as ${auth.user.email}. Sign out`}
                  onClick={handleSignOut}
                  disabled={isSigningOut}
                >
                  <FontAwesomeIcon icon={faRightFromBracket} size="2x" />
                </button>
                {signOutFailed && (
                  <span className="auth-control__error" role="alert">
                    Sign out failed, try again
                  </span>
                )}
              </span>
            )}
          </div>
        </div>
      </nav>
      <SecretBearRunModal
        isOpen={isSecretBearRunOpen}
        onClose={handleCloseSecretBearRun}
        triggerButtonRef={secretTriggerButtonRef}
      />
    </>
  );
};
