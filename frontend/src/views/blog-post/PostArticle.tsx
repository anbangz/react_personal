import * as React from "react";
import ReactMarkdown from "react-markdown";
import { BlogPost, Photo } from "../../blog/types";
import { Lightbox } from "../../components/lightbox/Lightbox";
import "./BlogPostPage.css";

const formatDate = (dateStr: string): string => {
  return new Date(dateStr).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
};

export interface PostArticleProps {
  post: BlogPost;
}

/**
 * A post as readers see it: title, date, photo gallery with lightbox, and the
 * markdown body. Shared by the public post page and the admin draft preview so
 * both render identically.
 */
export const PostArticle: React.FunctionComponent<PostArticleProps> = ({ post }) => {
  const [lightboxOpen, setLightboxOpen] = React.useState(false);
  const [lightboxIndex, setLightboxIndex] = React.useState(0);

  const photos: Photo[] = post.photos || [];
  const photoCount = photos.length;

  const handlePrev = React.useCallback(
    () => setLightboxIndex((i) => (i - 1 + photoCount) % photoCount),
    [photoCount]
  );

  const handleNext = React.useCallback(
    () => setLightboxIndex((i) => (i + 1) % photoCount),
    [photoCount]
  );

  const handleClose = React.useCallback(() => setLightboxOpen(false), []);

  return (
    <>
      <article>
        <h1 className="blog-post-page__title">{post.title}</h1>
        <time className="blog-post-page__date" dateTime={post.createdAt}>
          {formatDate(post.createdAt)}
        </time>

        {photos.length > 0 && (
          <div className="blog-post-page__gallery">
            {photos.map((photo, idx) => (
              <button
                key={idx}
                type="button"
                className="blog-post-page__gallery-btn"
                onClick={() => {
                  setLightboxIndex(idx);
                  setLightboxOpen(true);
                }}
                aria-label={`View photo: ${photo.caption || `Photo ${idx + 1}`}`}
              >
                <img
                  className="blog-post-page__gallery-img"
                  src={photo.src}
                  alt={photo.caption || `Photo ${idx + 1}`}
                />
              </button>
            ))}
          </div>
        )}

        {post.content && post.content.trim() && (
          <div className="blog-post-page__body">
            <ReactMarkdown>{post.content}</ReactMarkdown>
          </div>
        )}
      </article>

      {lightboxOpen && photos.length > 0 && (
        <Lightbox
          photos={photos}
          currentIndex={lightboxIndex}
          onClose={handleClose}
          onPrev={handlePrev}
          onNext={handleNext}
        />
      )}
    </>
  );
};
