import * as React from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { BlogPost, Photo } from "../../blog/types";
import {
  AdminApiError,
  createPost,
  deletePost,
  getAdminPost,
  updatePost,
} from "../../api/admin";
import { PostPreview } from "./PostPreview";
import { PhotoManager, PhotosUpdate } from "./PhotoManager";
import { clearDraft, draftKey, loadDraft, saveDraft } from "./draftStorage";
import { insertBlock, photoMarkdown } from "./markdown";
import { slugify } from "./slugify";
import "./AdminEditor.css";

interface PostForm {
  title: string;
  slug: string;
  summary: string;
  content: string;
  photos: Photo[];
  published: boolean;
}

const EMPTY_FORM: PostForm = {
  title: "",
  slug: "",
  summary: "",
  content: "",
  photos: [],
  published: false,
};

/** Navigation state the editor passes to itself after creating a post. */
interface EditorLocationState {
  created?: boolean;
}

/** The editor's single error; `field: "slug"` shows it next to the slug input. */
interface EditorError {
  message: string;
  field?: "slug";
}

type LoadState =
  | { status: "loading" }
  | { status: "ready" }
  | { status: "notFound" }
  | { status: "error"; message: string };

function formFromPost(post: BlogPost): PostForm {
  return {
    title: post.title,
    slug: post.slug,
    summary: post.summary ?? "",
    content: post.content ?? "",
    photos: (post.photos ?? []).slice().sort((a, b) => a.order - b.order),
    published: post.published,
  };
}

/** Photos as the API stores them, with `order` taken from list position. */
function orderedPhotos(photos: Photo[]): Photo[] {
  return photos.map((photo, index) => ({
    src: photo.src,
    caption: photo.caption ?? "",
    order: index,
  }));
}

/** Compares what the author can change, independent of key order or `order` fields. */
function sameForm(a: PostForm, b: PostForm): boolean {
  const canonical = (form: PostForm) =>
    JSON.stringify([
      form.title,
      form.slug,
      form.summary,
      form.content,
      form.published,
      form.photos.map((photo) => [photo.src, photo.caption ?? ""]),
    ]);
  return canonical(a) === canonical(b);
}

function isPostForm(value: unknown): value is PostForm {
  if (typeof value !== "object" || value === null) return false;
  const form = value as Record<string, unknown>;
  return (
    typeof form.title === "string" &&
    typeof form.slug === "string" &&
    typeof form.summary === "string" &&
    typeof form.content === "string" &&
    typeof form.published === "boolean" &&
    Array.isArray(form.photos) &&
    form.photos.every(
      (photo: unknown) =>
        typeof photo === "object" &&
        photo !== null &&
        typeof (photo as Record<string, unknown>).src === "string"
    )
  );
}

/** The stored draft when it differs from `saved`; a stale or equal one is dropped. */
function differingDraft(key: string, saved: PostForm): PostForm | null {
  const draft = loadDraft(key);
  if (isPostForm(draft) && !sameForm(draft, saved)) return draft;
  clearDraft(key);
  return null;
}

/** Whether a restored new-post slug was typed by hand (vs. derived from the title). */
function slugWasEdited(form: PostForm): boolean {
  return form.slug !== "" && form.slug !== slugify(form.title);
}

function isAuthError(err: unknown): boolean {
  return err instanceof AdminApiError && err.status === 401;
}

export interface PostEditorProps {
  /** The post to edit; undefined for a new post. */
  slug?: string;
}

export const PostEditor = ({ slug }: PostEditorProps): React.ReactElement => {
  const navigate = useNavigate();
  const location = useLocation();
  const locationState = location.state as EditorLocationState | null;
  const isNew = slug === undefined;
  const storageKey = draftKey(slug);

  // A new post's draft is restored right away; an existing post's once it loads.
  const [initialDraft] = React.useState(() =>
    isNew ? differingDraft(storageKey, EMPTY_FORM) : null
  );

  // Only a "just created" flag travels in history state. The post itself is
  // always fetched: history state survives reloads and would otherwise
  // resurrect an older copy of the post.
  const [created, setCreated] = React.useState(Boolean(locationState?.created));
  const [justSaved, setJustSaved] = React.useState(created);

  const [load, setLoad] = React.useState<LoadState>(
    isNew ? { status: "ready" } : { status: "loading" }
  );
  const [form, setForm] = React.useState<PostForm>(initialDraft ?? EMPTY_FORM);
  const [savedForm, setSavedForm] = React.useState<PostForm>(EMPTY_FORM);
  const [restored, setRestored] = React.useState(initialDraft !== null);
  const [createdAt, setCreatedAt] = React.useState(() => new Date().toISOString());
  const [slugEdited, setSlugEdited] = React.useState(
    initialDraft ? slugWasEdited(initialDraft) : false
  );
  const [saving, setSaving] = React.useState(false);
  const [uploading, setUploading] = React.useState(false);
  const [error, setError] = React.useState<EditorError | null>(null);
  const [view, setView] = React.useState<"write" | "preview">("write");

  const [confirmingDelete, setConfirmingDelete] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const cancelDeleteRef = React.useRef<HTMLButtonElement>(null);

  const slugRef = React.useRef<HTMLInputElement>(null);
  const contentRef = React.useRef<HTMLTextAreaElement>(null);
  // Last caret position in the content box; null until the box is used.
  const caretRef = React.useRef<number | null>(null);
  // Caret to restore (with focus) after an Insert re-renders the content.
  const pendingCaretRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    if (load.status !== "loading" || slug === undefined) return;
    let cancelled = false;

    getAdminPost(slug)
      .then((post) => {
        if (cancelled) return;
        const loaded = formFromPost(post);
        const draft = differingDraft(storageKey, loaded);
        setForm(draft ?? loaded);
        setSavedForm(loaded);
        setRestored(draft !== null);
        setCreatedAt(post.createdAt);
        setLoad({ status: "ready" });
      })
      .catch((err: Error) => {
        if (cancelled || isAuthError(err)) return;
        if (err instanceof AdminApiError && err.status === 404) {
          setLoad({ status: "notFound" });
        } else {
          setLoad({ status: "error", message: err.message });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [load.status, slug, storageKey]);

  // Consume the one-shot "created" flag so a reload doesn't show it again.
  React.useEffect(() => {
    if (locationState?.created) {
      navigate(`${location.pathname}${location.search}`, { replace: true, state: null });
    }
  }, [location.pathname, location.search, locationState, navigate]);

  const dirty = !sameForm(form, savedForm);

  // Keep unsaved changes in sessionStorage so leaving the editor (a 401, a link,
  // a reload) never loses them.
  React.useEffect(() => {
    if (load.status !== "ready") return;
    if (dirty) saveDraft(storageKey, form);
    else clearDraft(storageKey);
  }, [dirty, form, load.status, storageKey]);

  // Warn before closing the tab with unsaved edits (sessionStorage dies with it).
  React.useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  React.useEffect(() => {
    if (confirmingDelete) cancelDeleteRef.current?.focus();
  }, [confirmingDelete]);

  React.useEffect(() => {
    if (error?.field !== "slug" || !slugRef.current) return;
    slugRef.current.focus();
    slugRef.current.scrollIntoView?.({ block: "center" });
  }, [error]);

  React.useLayoutEffect(() => {
    const caret = pendingCaretRef.current;
    const textarea = contentRef.current;
    if (caret === null || !textarea) return;
    pendingCaretRef.current = null;
    textarea.focus();
    textarea.setSelectionRange(caret, caret);
  }, [form.content, view]);

  const update = (changes: Partial<PostForm>) => {
    setForm((current) => ({ ...current, ...changes }));
    setJustSaved(false);
  };

  const clearSlugError = () => {
    if (error?.field === "slug") setError(null);
  };

  const handleTitle = (title: string) => {
    setForm((current) => ({
      ...current,
      title,
      slug: isNew && !slugEdited ? slugify(title) : current.slug,
    }));
    setJustSaved(false);
    if (isNew && !slugEdited) clearSlugError();
  };

  const handleSlug = (value: string) => {
    // Clearing the slug hands it back to the title.
    setSlugEdited(value !== "");
    update({ slug: value });
    clearSlugError();
  };

  const handlePhotos = React.useCallback((change: PhotosUpdate) => {
    setForm((current) => ({ ...current, photos: change(current.photos) }));
    setJustSaved(false);
  }, []);

  const handleUploadError = React.useCallback((message: string | null) => {
    setError(message === null ? null : { message });
  }, []);

  const rememberCaret = () => {
    if (contentRef.current) caretRef.current = contentRef.current.selectionStart;
  };

  const handleInsert = (photo: Photo) => {
    const result = insertBlock(form.content, caretRef.current, photoMarkdown(photo));
    caretRef.current = result.cursor;
    pendingCaretRef.current = result.cursor;
    update({ content: result.text });
    // On narrow screens the content box is hidden while previewing.
    setView("write");
  };

  const handleDiscard = () => {
    clearDraft(storageKey);
    setForm(savedForm);
    setSlugEdited(false);
    setRestored(false);
    setError(null);
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving || uploading) return;

    const submitted = form;
    setSaving(true);
    setError(null);
    try {
      if (slug === undefined) {
        const post = await createPost({
          slug: submitted.slug.trim(),
          title: submitted.title,
          summary: submitted.summary,
          content: submitted.content,
          photos: orderedPhotos(submitted.photos),
          published: submitted.published,
        });
        clearDraft(storageKey);
        const state: EditorLocationState = { created: true };
        navigate(`/admin/edit/${encodeURIComponent(post.slug)}`, {
          replace: true,
          state,
        });
        return;
      }
      await updatePost(slug, {
        title: submitted.title,
        summary: submitted.summary,
        content: submitted.content,
        photos: orderedPhotos(submitted.photos),
        published: submitted.published,
      });
      // Compare later edits against what was sent; keystrokes made while the
      // request was in flight stay in the form and show as unsaved.
      setSavedForm(submitted);
      setJustSaved(true);
      setCreated(false);
      setRestored(false);
      setSaving(false);
    } catch (err) {
      // A 401 swaps the shell to sign-in; the draft stays in sessionStorage.
      if (isAuthError(err)) return;
      const message = (err as Error).message;
      setError({
        message: `Couldn't save: ${message}`,
        field: isNew && /slug/i.test(message) ? "slug" : undefined,
      });
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (slug === undefined) return;
    setDeleting(true);
    setError(null);
    try {
      await deletePost(slug);
      clearDraft(storageKey);
      navigate("/admin");
    } catch (err) {
      if (isAuthError(err)) return;
      setError({ message: `Couldn't delete: ${(err as Error).message}` });
      setDeleting(false);
    }
  };

  const heading = isNew ? "New post" : "Edit post";
  const backLink = (
    <Link to="/admin" className="admin-editor__back">
      &larr; Back to posts
    </Link>
  );

  if (load.status === "loading") {
    return (
      <div className="admin-editor">
        {backLink}
        <h1 className="admin-editor__heading">{heading}</h1>
        <p className="admin-editor__muted">Loading...</p>
      </div>
    );
  }

  if (load.status === "notFound" || load.status === "error") {
    return (
      <div className="admin-editor">
        {backLink}
        <h1 className="admin-editor__heading">{heading}</h1>
        <p className="admin-editor__error" role="alert">
          {load.status === "notFound"
            ? `Post not found: ${slug}`
            : `Failed to load ${slug}: ${load.message}`}
        </p>
        {load.status === "error" && (
          <button
            type="button"
            className="button is-small"
            onClick={() => setLoad({ status: "loading" })}
          >
            Retry
          </button>
        )}
      </div>
    );
  }

  let saveStatus: string | null = null;
  if (saving) saveStatus = "Saving...";
  else if (dirty) saveStatus = "Unsaved changes";
  else if (justSaved) saveStatus = "Saved";

  const slugError = error?.field === "slug" ? error : null;

  return (
    <div className="admin-editor">
      {backLink}
      <h1 className="admin-editor__heading">{heading}</h1>

      {created && (
        <p className="admin-editor__notice" role="status">
          Created — now editing
        </p>
      )}
      {restored && (
        <div className="admin-editor__notice" role="status">
          <span>Restored unsaved changes</span>
          <button type="button" className="button is-small" onClick={handleDiscard}>
            Discard
          </button>
        </div>
      )}

      <form className="admin-editor__form" onSubmit={handleSave} noValidate>
        <div className="admin-editor__field">
          <label className="admin-editor__label" htmlFor="post-title">
            Title
          </label>
          <input
            id="post-title"
            className="admin-editor__input"
            type="text"
            value={form.title}
            onChange={(e) => handleTitle(e.target.value)}
          />
        </div>

        {isNew ? (
          <div className="admin-editor__field">
            <label className="admin-editor__label" htmlFor="post-slug">
              Slug
            </label>
            <input
              id="post-slug"
              ref={slugRef}
              className="admin-editor__input"
              type="text"
              value={form.slug}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              aria-invalid={slugError ? true : undefined}
              aria-describedby={slugError ? "post-slug-error post-slug-hint" : "post-slug-hint"}
              onChange={(e) => handleSlug(e.target.value)}
            />
            {slugError && (
              <p id="post-slug-error" className="admin-editor__error" role="alert">
                {slugError.message}
              </p>
            )}
            <p id="post-slug-hint" className="admin-editor__hint">
              Lowercase letters, numbers and hyphens. The post will live at /blog/
              {form.slug || "..."}; the slug can't change after the first save.
            </p>
          </div>
        ) : (
          <p className="admin-editor__slug">
            <span className="admin-editor__label">Slug</span> <code>{slug}</code>
          </p>
        )}

        <div className="admin-editor__field">
          <label className="admin-editor__label" htmlFor="post-summary">
            Summary (optional)
          </label>
          <textarea
            id="post-summary"
            className="admin-editor__input"
            rows={2}
            value={form.summary}
            onChange={(e) => update({ summary: e.target.value })}
          />
        </div>

        <div className="admin-editor__view-toggle" role="group" aria-label="Editor view">
          <button
            type="button"
            className="button is-small"
            aria-pressed={view === "write"}
            onClick={() => setView("write")}
          >
            Write
          </button>
          <button
            type="button"
            className="button is-small"
            aria-pressed={view === "preview"}
            onClick={() => setView("preview")}
          >
            Preview
          </button>
        </div>

        <div className={`admin-editor__panes admin-editor__panes--${view}`}>
          <div className="admin-editor__pane admin-editor__pane--write">
            <label className="admin-editor__label" htmlFor="post-content">
              Content
            </label>
            <textarea
              id="post-content"
              ref={contentRef}
              className="admin-editor__input admin-editor__content"
              value={form.content}
              placeholder="Write in Markdown..."
              onChange={(e) => {
                caretRef.current = e.target.selectionStart;
                update({ content: e.target.value });
              }}
              onSelect={rememberCaret}
              onBlur={rememberCaret}
            />
          </div>
          <section
            className="admin-editor__pane admin-editor__pane--preview"
            aria-label="Preview"
          >
            <span className="admin-editor__label" aria-hidden="true">
              Preview
            </span>
            <div className="admin-editor__preview">
              <PostPreview
                title={form.title}
                content={form.content}
                photos={form.photos}
                createdAt={createdAt}
              />
            </div>
          </section>
        </div>

        <PhotoManager
          photos={form.photos}
          onChange={handlePhotos}
          onInsert={handleInsert}
          onUploadingChange={setUploading}
          onError={handleUploadError}
        />

        <div className="admin-editor__field admin-editor__published">
          <input
            id="post-published"
            type="checkbox"
            checked={form.published}
            onChange={(e) => update({ published: e.target.checked })}
          />
          <label htmlFor="post-published">Published</label>
          <span className="admin-editor__hint">
            {form.published ? "Visible on /blog after you save." : "Draft: only you can see it."}
          </span>
        </div>

        <div className="admin-editor__actions">
          {error && !slugError && (
            <p className="admin-editor__error admin-editor__error-region" role="alert">
              {error.message}
            </p>
          )}
          <button
            type="submit"
            className="button is-primary admin-editor__save"
            disabled={saving || uploading}
          >
            Save
          </button>
          {saveStatus && <span className="admin-editor__status">{saveStatus}</span>}
          {slug !== undefined && (
            <span className="admin-editor__links">
              {savedForm.published && (
                <Link to={`/blog/${encodeURIComponent(slug)}`} className="button is-small">
                  View on site
                </Link>
              )}
              <Link
                to={`/admin/preview/${encodeURIComponent(slug)}`}
                className="button is-small"
              >
                Open preview
              </Link>
            </span>
          )}
        </div>
      </form>

      {!isNew && (
        <div className="admin-editor__danger-zone">
          <button
            type="button"
            className="button is-small admin-editor__delete"
            onClick={() => {
              setError(null);
              setConfirmingDelete(true);
            }}
            disabled={confirmingDelete}
          >
            Delete post
          </button>

          {confirmingDelete && (
            <div className="admin-editor__confirm" role="group" aria-label="Delete this post?">
              <p>
                Delete this post? &ldquo;{savedForm.title || slug}&rdquo; will be removed for
                good.
              </p>
              <div className="admin-editor__confirm-actions">
                <button
                  type="button"
                  className="button is-small admin-editor__danger"
                  onClick={handleDelete}
                  disabled={deleting}
                >
                  {deleting ? "Deleting..." : "Yes, delete"}
                </button>
                <button
                  ref={cancelDeleteRef}
                  type="button"
                  className="button is-small"
                  onClick={() => setConfirmingDelete(false)}
                  disabled={deleting}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
