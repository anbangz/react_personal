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
import { MarkdownPreview } from "./MarkdownPreview";
import { PhotoManager, PhotosUpdate } from "./PhotoManager";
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
export interface EditorLocationState {
  justSaved?: boolean;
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

function sameForm(a: PostForm, b: PostForm): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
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
  const isNew = slug === undefined;

  // Only a "just saved" flag travels in history state. The post itself is always
  // fetched: history state survives reloads and would otherwise resurrect an
  // older copy of the post.
  const [justSaved, setJustSaved] = React.useState(
    Boolean((location.state as EditorLocationState | null)?.justSaved)
  );

  const [load, setLoad] = React.useState<LoadState>(
    isNew ? { status: "ready" } : { status: "loading" }
  );
  const [form, setForm] = React.useState<PostForm>(EMPTY_FORM);
  const [savedForm, setSavedForm] = React.useState<PostForm>(EMPTY_FORM);
  const [slugEdited, setSlugEdited] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [saveError, setSaveError] = React.useState<string | null>(null);
  const [uploading, setUploading] = React.useState(false);
  const [view, setView] = React.useState<"write" | "preview">("write");

  const [confirmingDelete, setConfirmingDelete] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const [deleteError, setDeleteError] = React.useState<string | null>(null);
  const cancelDeleteRef = React.useRef<HTMLButtonElement>(null);

  const contentRef = React.useRef<HTMLTextAreaElement>(null);
  // Last caret position in the content box; null until the box is used.
  const caretRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    if (load.status !== "loading" || slug === undefined) return;
    let cancelled = false;

    getAdminPost(slug)
      .then((post) => {
        if (cancelled) return;
        const loaded = formFromPost(post);
        setForm(loaded);
        setSavedForm(loaded);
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
  }, [load.status, slug]);

  // Consume the one-shot "just saved" flag so a reload doesn't show it again.
  React.useEffect(() => {
    if ((location.state as EditorLocationState | null)?.justSaved) {
      navigate(`${location.pathname}${location.search}`, { replace: true, state: null });
    }
  }, [location, navigate]);

  const dirty = !sameForm(form, savedForm);

  // Warn before closing or reloading the tab with unsaved edits.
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

  const update = (changes: Partial<PostForm>) => {
    setForm((current) => ({ ...current, ...changes }));
    setJustSaved(false);
  };

  const handleTitle = (title: string) => {
    setForm((current) => ({
      ...current,
      title,
      slug: isNew && !slugEdited ? slugify(title) : current.slug,
    }));
    setJustSaved(false);
  };

  const handleSlug = (value: string) => {
    // Clearing the slug hands it back to the title.
    setSlugEdited(value !== "");
    update({ slug: value });
  };

  const handlePhotos = React.useCallback((change: PhotosUpdate) => {
    setForm((current) => ({ ...current, photos: change(current.photos) }));
    setJustSaved(false);
  }, []);

  const rememberCaret = () => {
    if (contentRef.current) caretRef.current = contentRef.current.selectionStart;
  };

  const handleInsert = (photo: Photo) => {
    setForm((current) => {
      const result = insertBlock(current.content, caretRef.current, photoMarkdown(photo));
      caretRef.current = result.cursor;
      return { ...current, content: result.text };
    });
    setJustSaved(false);
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving || uploading) return;

    const submitted = form;
    setSaving(true);
    setSaveError(null);
    try {
      if (slug === undefined) {
        const created = await createPost({
          slug: submitted.slug.trim(),
          title: submitted.title,
          summary: submitted.summary,
          content: submitted.content,
          photos: orderedPhotos(submitted.photos),
          published: submitted.published,
        });
        const state: EditorLocationState = { justSaved: true };
        navigate(`/admin/edit/${encodeURIComponent(created.slug)}`, {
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
      setSaving(false);
    } catch (err) {
      if (isAuthError(err)) return;
      setSaveError((err as Error).message);
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (slug === undefined) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deletePost(slug);
      navigate("/admin");
    } catch (err) {
      if (isAuthError(err)) return;
      setDeleteError((err as Error).message);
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

  return (
    <div className="admin-editor">
      {backLink}
      <h1 className="admin-editor__heading">{heading}</h1>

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
              className="admin-editor__input"
              type="text"
              value={form.slug}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              aria-describedby="post-slug-hint"
              onChange={(e) => handleSlug(e.target.value)}
            />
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
              <MarkdownPreview title={form.title} content={form.content} />
            </div>
          </section>
        </div>

        <PhotoManager
          photos={form.photos}
          onChange={handlePhotos}
          onInsert={handleInsert}
          onUploadingChange={setUploading}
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

        {saveError && (
          <p className="admin-editor__error" role="alert">
            Couldn't save: {saveError}
          </p>
        )}

        <div className="admin-editor__actions">
          <button
            type="submit"
            className="button admin-editor__save"
            disabled={saving || uploading}
          >
            Save
          </button>
          {saveStatus && <span className="admin-editor__status">{saveStatus}</span>}
          {slug !== undefined && (
            <Link
              to={`/admin/preview/${encodeURIComponent(slug)}`}
              className="button is-small admin-editor__preview-link"
            >
              Open preview
            </Link>
          )}
          {!isNew && (
            <button
              type="button"
              className="button is-small admin-editor__delete"
              onClick={() => {
                setDeleteError(null);
                setConfirmingDelete(true);
              }}
              disabled={confirmingDelete}
            >
              Delete post
            </button>
          )}
        </div>
      </form>

      {confirmingDelete && (
        <div className="admin-editor__confirm" role="group" aria-label="Delete this post?">
          <p>
            Delete this post? &ldquo;{savedForm.title || slug}&rdquo; will be removed for good.
          </p>
          {deleteError && (
            <p className="admin-editor__error" role="alert">
              Couldn't delete: {deleteError}
            </p>
          )}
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
  );
};
