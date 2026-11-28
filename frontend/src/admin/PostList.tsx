import * as React from "react";
import { Link, useSearchParams } from "react-router-dom";
import { BlogPost } from "../blog/types";
import { AdminApiError, listAllPosts } from "../api/admin";
import "./PostList.css";

const formatDate = (dateStr: string): string =>
  new Date(dateStr).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });

function parsePage(value: string | null): number {
  const page = Number.parseInt(value ?? "", 10);
  return Number.isFinite(page) && page > 0 ? page : 1;
}

type ListState =
  | { key: string; status: "loading" }
  | { key: string; status: "error"; message: string }
  | { key: string; status: "loaded"; posts: BlogPost[]; total: number; pageSize: number };

export const PostList = (): React.ReactElement => {
  const [searchParams, setSearchParams] = useSearchParams();
  const page = parsePage(searchParams.get("page"));

  const [reloadToken, setReloadToken] = React.useState(0);
  // Results are keyed by the request that produced them, so a page change never
  // renders the previous page's rows (even for the one frame before the effect).
  const requestKey = `${page}:${reloadToken}`;
  const [state, setState] = React.useState<ListState>({ key: "", status: "loading" });

  React.useEffect(() => {
    let cancelled = false;

    listAllPosts(page)
      .then((result) => {
        if (cancelled) return;
        setState({
          key: requestKey,
          status: "loaded",
          posts: result.posts ?? [],
          total: result.total,
          pageSize: result.limit > 0 ? result.limit : 1,
        });
      })
      .catch((err: Error) => {
        if (cancelled) return;
        // A 401 already sent the admin shell back to the sign-in screen.
        if (err instanceof AdminApiError && err.status === 401) return;
        setState({ key: requestKey, status: "error", message: err.message });
      });

    return () => {
      cancelled = true;
    };
  }, [page, requestKey]);

  const current: ListState =
    state.key === requestKey ? state : { key: requestKey, status: "loading" };
  const loading = current.status === "loading";
  const error = current.status === "error" ? current.message : null;
  const posts = current.status === "loaded" ? current.posts : [];
  const totalPages =
    current.status === "loaded" ? Math.ceil(current.total / current.pageSize) : 0;

  const goToPage = (next: number) => {
    setSearchParams(next > 1 ? { page: String(next) } : {});
  };

  return (
    <div className="admin-posts">
      <div className="admin-posts__toolbar">
        <h1 className="admin-posts__heading">Posts</h1>
        <Link to="/admin/new" className="button admin-posts__new">
          New post
        </Link>
      </div>

      {loading && <p className="admin-posts__loading">Loading...</p>}

      {error && (
        <div className="admin-posts__error" role="alert">
          <p>Failed to load posts: {error}</p>
          <button
            className="button is-small"
            type="button"
            onClick={() => setReloadToken((token) => token + 1)}
          >
            Retry
          </button>
        </div>
      )}

      {!loading && !error && posts.length === 0 && (
        <p className="admin-posts__empty">No posts yet. Write the first one.</p>
      )}

      {!loading && !error && posts.length > 0 && (
        <ul className="admin-posts__list">
          {posts.map((post) => (
            <li key={post.slug} className="admin-posts__item">
              <div className="admin-posts__main">
                <span className="admin-posts__title">{post.title}</span>
                <span className="admin-posts__meta">
                  <span
                    className={`admin-posts__status admin-posts__status--${
                      post.published ? "published" : "draft"
                    }`}
                  >
                    {post.published ? "Published" : "Draft"}
                  </span>
                  <time className="admin-posts__date" dateTime={post.createdAt}>
                    {formatDate(post.createdAt)}
                  </time>
                </span>
              </div>
              <div className="admin-posts__actions">
                <Link
                  to={`/admin/edit/${encodeURIComponent(post.slug)}`}
                  className="button is-small"
                  aria-label={`Edit ${post.title}`}
                >
                  Edit
                </Link>
                <Link
                  to={`/admin/preview/${encodeURIComponent(post.slug)}`}
                  className="button is-small"
                  aria-label={`Preview ${post.title}`}
                >
                  Preview
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}

      {!loading && !error && totalPages > 1 && (
        <nav className="admin-posts__pagination" aria-label="Pagination">
          <button
            className="button is-small"
            type="button"
            disabled={page <= 1}
            onClick={() => goToPage(page - 1)}
          >
            Previous
          </button>
          <span className="admin-posts__page-info">
            Page {page} of {totalPages}
          </span>
          <button
            className="button is-small"
            type="button"
            disabled={page >= totalPages}
            onClick={() => goToPage(page + 1)}
          >
            Next
          </button>
        </nav>
      )}
    </div>
  );
};
