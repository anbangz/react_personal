import * as React from "react";
import { Link, useParams } from "react-router-dom";
import { AdminApiError, getAdminPost } from "../../api/admin";
import { BlogPost } from "../../blog/types";
import { PostArticle } from "../../views/blog-post/PostArticle";
import "./AdminPreview.css";

type PreviewState =
  | { status: "loading" }
  | { status: "notFound" }
  | { status: "error"; message: string }
  | { status: "loaded"; post: BlogPost };

const BackToPosts = () => (
  <Link to="/admin" className="button is-small">
    Back to posts
  </Link>
);

/**
 * /admin/preview/:slug — any post, drafts included, rendered with the same
 * PostArticle (and styles) as the public /blog/:slug page.
 */
export const AdminPreview = (): React.ReactElement => {
  const { slug = "" } = useParams<{ slug: string }>();
  const [state, setState] = React.useState<PreviewState>({ status: "loading" });
  const [reloadToken, setReloadToken] = React.useState(0);

  React.useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });

    getAdminPost(slug)
      .then((post) => {
        if (!cancelled) setState({ status: "loaded", post });
      })
      .catch((err: Error) => {
        if (cancelled) return;
        if (err instanceof AdminApiError && err.status === 404) {
          setState({ status: "notFound" });
        } else {
          setState({ status: "error", message: err.message });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [slug, reloadToken]);

  if (state.status === "loading") {
    return <p className="admin-status">Loading preview...</p>;
  }

  if (state.status === "notFound") {
    return (
      <div className="admin-preview__message">
        <p>
          There&apos;s no post with the slug <code>{slug}</code>.
        </p>
        <BackToPosts />
      </div>
    );
  }

  if (state.status === "error") {
    return (
      <div className="admin-preview__message">
        <p className="admin-preview__error" role="alert">
          Couldn&apos;t load the post: {state.message}
        </p>
        <div className="admin-preview__actions">
          <button
            className="button is-small"
            type="button"
            onClick={() => setReloadToken((token) => token + 1)}
          >
            Try again
          </button>
          <BackToPosts />
        </div>
      </div>
    );
  }

  const { post } = state;
  const publicPath = `/blog/${post.slug}`;

  return (
    <div className="blog-post-page admin-preview">
      <section className="admin-preview__banner" aria-labelledby="admin-preview-heading">
        <div className="admin-preview__banner-text">
          <h2 id="admin-preview-heading" className="admin-preview__heading">
            Draft preview
          </h2>
          {post.published ? (
            <p className="admin-preview__status">
              Published at <Link to={publicPath}>{publicPath}</Link>
            </p>
          ) : (
            <p className="admin-preview__status">
              Draft, not on /blog yet. Readers will see it at{" "}
              <code>{publicPath}</code>
            </p>
          )}
        </div>
        <div className="admin-preview__actions">
          <Link
            to={`/admin/edit/${encodeURIComponent(post.slug)}`}
            className="button is-small"
          >
            Edit
          </Link>
          <Link to="/admin" className="button is-small">
            All posts
          </Link>
        </div>
      </section>

      <PostArticle post={post} />
    </div>
  );
};
