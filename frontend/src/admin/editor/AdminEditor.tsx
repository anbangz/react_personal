import * as React from "react";
import { useParams } from "react-router-dom";
import { PostEditor } from "./PostEditor";

/** /admin/new and /admin/edit/:slug. */
export const AdminEditor = (): React.ReactElement => {
  const { slug } = useParams<{ slug: string }>();
  // A fresh editor per post, so moving from /new to /edit/:slug after the first
  // save (or between posts) never carries state across.
  return <PostEditor key={slug ?? "new"} slug={slug} />;
};
