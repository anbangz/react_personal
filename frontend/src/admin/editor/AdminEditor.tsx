import * as React from "react";
import { Link, useParams } from "react-router-dom";

/** Placeholder for /admin/new and /admin/edit/:slug; replaced by the post editor (M4). */
export const AdminEditor = (): React.ReactElement => {
  const { slug } = useParams<{ slug: string }>();

  return (
    <div>
      <h1>{slug ? "Edit post" : "New post"}</h1>
      {slug && <p>Slug: {slug}</p>}
      <p>The editor is coming soon.</p>
      <Link to="/admin">Back to posts</Link>
    </div>
  );
};
