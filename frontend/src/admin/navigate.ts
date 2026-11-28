/**
 * Full-page navigation (leaving the SPA), e.g. to the API's sign-in or the WorkOS
 * logout URL. Kept in its own module so tests can mock it; jsdom can't navigate.
 */
export function navigateTo(url: string): void {
  window.location.assign(url);
}

/** Full-page navigation that replaces the current history entry. */
export function replaceTo(url: string): void {
  window.location.replace(url);
}
