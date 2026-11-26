import * as React from "react";
import { BlogPost, Photo } from "../../blog/types";
import { PostArticle } from "../../views/blog-post/PostArticle";

export interface PostPreviewProps {
  title: string;
  content: string;
  photos: Photo[];
  /** The post's creation date, or "now" for a post that isn't saved yet. */
  createdAt: string;
}

/**
 * The editor's live preview: the same PostArticle (title, date, photo gallery,
 * body) and styles as the public post page and the draft preview.
 */
export const PostPreview: React.FunctionComponent<PostPreviewProps> = ({
  title,
  content,
  photos,
  createdAt,
}) => {
  const post: BlogPost = {
    id: "preview",
    slug: "",
    title: title.trim() || "Untitled",
    content,
    photos,
    published: false,
    createdAt,
    updatedAt: createdAt,
  };

  return (
    <div className="blog-post-page admin-editor__preview-article">
      <PostArticle post={post} />
      {!content.trim() && photos.length === 0 && (
        <p className="admin-editor__muted">Nothing to preview yet.</p>
      )}
    </div>
  );
};
