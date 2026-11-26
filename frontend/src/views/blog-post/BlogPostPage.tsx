import * as React from "react";
import { useParams, Link } from "react-router-dom";
import { BlogPost } from "../../blog/types";
import { fetchPost } from "../../api/client";
import { PostArticle } from "./PostArticle";
import "./BlogPostPage.css";

export const BlogPostPage = () => {
  const { slug } = useParams<{ slug: string }>();
  const [post, setPost] = React.useState<BlogPost | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!slug) return;
    let cancelled = false;
    setLoading(true);
    setError(null);

    fetchPost(slug)
      .then((result) => {
        if (!cancelled) {
          setPost(result);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err.message);
          setLoading(false);
        }
      });

    return () => { cancelled = true; };
  }, [slug]);

  if (loading) {
    return (
      <div>
        <section className="section">
          <div className="container">
            <div className="blog-post-page">
              <p className="blog-post-page__loading">Loading...</p>
            </div>
          </div>
        </section>
      </div>
    );
  }

  if (error || !post) {
    return (
      <div>
        <section className="section">
          <div className="container">
            <div className="blog-post-page">
              <p className="blog-post-page__error">
                {error || "Post not found."}
              </p>
              <Link to="/blog" className="button is-small">
                Back to Blog
              </Link>
            </div>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div>
      <section className="section">
        <div className="container">
          <div className="blog-post-page">
            <Link to="/blog" className="blog-post-page__back">
              &larr; Back to Blog
            </Link>

            <PostArticle key={post.slug} post={post} />
          </div>
        </div>
      </section>
    </div>
  );
};
