import * as React from "react";
import { Link, useParams } from "react-router-dom";

/** Placeholder for /admin/preview/:slug; replaced by the draft preview (M5). */
export const AdminPreview = (): React.ReactElement => {
  const { slug } = useParams<{ slug: string }>();

  return (
    <div>
      <h1>Draft preview</h1>
      <p>Slug: {slug}</p>
      <p>Draft preview is coming soon.</p>
      <Link to="/admin">Back to posts</Link>
    </div>
  );
};
