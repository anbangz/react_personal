/**
 * Unsaved editor changes, kept in sessionStorage so they survive leaving the
 * editor: a 401 (the shell swaps to sign-in, and the AuthKit round trip returns
 * to the same tab), in-app navigation, or a reload. Storage can be unavailable
 * (private mode, quota), so every access is best-effort.
 */

const PREFIX = "blog-admin-draft:";

/** The storage key for a post's draft; `undefined` is the new-post editor. */
export function draftKey(slug: string | undefined): string {
  return `${PREFIX}${slug ?? "new"}`;
}

/** The stored value for `key`, parsed from JSON, or null. */
export function loadDraft(key: string): unknown {
  try {
    const raw = window.sessionStorage.getItem(key);
    return raw === null ? null : (JSON.parse(raw) as unknown);
  } catch {
    return null;
  }
}

export function saveDraft(key: string, value: unknown): void {
  try {
    window.sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Best effort: the beforeunload warning still guards a reload.
  }
}

export function clearDraft(key: string): void {
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // Nothing to clear when storage is unavailable.
  }
}
