import * as React from "react";
import ReactMarkdown from "react-markdown";
// The same markup and styles as the public post page body (BlogPostPage).
import "../../views/blog-post/BlogPostPage.css";

export interface MarkdownPreviewProps {
  title: string;
  content: string;
}

export const MarkdownPreview: React.FunctionComponent<MarkdownPreviewProps> = ({
  title,
  content,
}) => (
  <article className="blog-post-page admin-editor__preview-article">
    <h1 className="blog-post-page__title">{title.trim() || "Untitled"}</h1>
    {content.trim() ? (
      <div className="blog-post-page__body">
        <ReactMarkdown>{content}</ReactMarkdown>
      </div>
    ) : (
      <p className="admin-editor__muted">Nothing to preview yet.</p>
    )}
  </article>
);
