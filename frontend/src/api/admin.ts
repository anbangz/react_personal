import { BlogPost, PaginatedPostsResponse, Photo } from "../blog/types";
import { API_BASE } from "./client";

export class AdminApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "AdminApiError";
    this.status = status;
  }
}

export interface AdminUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
}

export interface CreatePostRequest {
  slug: string;
  title: string;
  summary?: string;
  content: string;
  photos?: Photo[];
  published: boolean;
}

export interface UpdatePostRequest {
  title?: string;
  summary?: string;
  content?: string;
  photos?: Photo[];
  published?: boolean;
}

export const ADMIN_PAGE_SIZE = 20;

type UnauthorizedListener = () => void;

const unauthorizedListeners = new Set<UnauthorizedListener>();

/**
 * Registers a listener called whenever an admin or auth request gets a 401, so the
 * admin shell can return to the sign-in screen no matter which screen made the call.
 */
export function subscribeUnauthorized(listener: UnauthorizedListener): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

async function errorMessage(response: Response): Promise<string> {
  const body: unknown = await response.json().catch((): null => null);
  if (
    body !== null &&
    typeof body === "object" &&
    "error" in body &&
    typeof body.error === "string" &&
    body.error !== ""
  ) {
    return body.error;
  }
  return `API error: ${response.status}`;
}

/** Status of an AdminApiError for a request that never reached the server. */
const NETWORK_ERROR_STATUS = 0;

const NETWORK_ERROR_MESSAGE = "Can't reach the server. Check your connection and try again.";

/** fetch with cookies; a network failure (fetch's TypeError) becomes a plain-words error. */
async function credentialedFetch(path: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await fetch(`${API_BASE}${path}`, { ...init, credentials: "include" });
  } catch (err) {
    if (err instanceof TypeError) {
      throw new AdminApiError(NETWORK_ERROR_STATUS, NETWORK_ERROR_MESSAGE);
    }
    throw err;
  }
}

async function adminRequest(path: string, init: RequestInit = {}): Promise<Response> {
  const response = await credentialedFetch(path, init);
  if (!response.ok) {
    if (response.status === 401) {
      unauthorizedListeners.forEach((listener) => listener());
    }
    throw new AdminApiError(response.status, await errorMessage(response));
  }
  return response;
}

async function adminJSON<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await adminRequest(path, init);
  return response.json() as Promise<T>;
}

function jsonInit(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

function postPath(slug: string): string {
  return `/admin/posts/${encodeURIComponent(slug)}`;
}

/**
 * The signed-in admin, or null when there is no valid session. Any other failure
 * (e.g. 503 while the sign-in service is unavailable) throws, so callers never
 * mistake it for being signed out.
 */
export async function getMe(): Promise<AdminUser | null> {
  const response = await credentialedFetch("/auth/me");
  if (response.status === 401) {
    return null;
  }
  if (!response.ok) {
    throw new AdminApiError(response.status, await errorMessage(response));
  }
  return response.json() as Promise<AdminUser>;
}

/** Full-page sign-in URL; the API redirects back to `returnTo` after AuthKit. */
export function loginUrl(returnTo: string): string {
  return `${API_BASE}/auth/login?returnTo=${encodeURIComponent(returnTo)}`;
}

/** Clears the session cookie; resolves to the WorkOS logout URL ("" when none). */
export async function logout(): Promise<string> {
  const result = await adminJSON<{ logoutUrl?: string }>("/auth/logout", {
    method: "POST",
  });
  return result.logoutUrl ?? "";
}

export async function listAllPosts(page: number = 1): Promise<PaginatedPostsResponse> {
  return adminJSON<PaginatedPostsResponse>(
    `/admin/posts?page=${page}&limit=${ADMIN_PAGE_SIZE}`
  );
}

export async function getAdminPost(slug: string): Promise<BlogPost> {
  return adminJSON<BlogPost>(postPath(slug));
}

export async function createPost(req: CreatePostRequest): Promise<BlogPost> {
  return adminJSON<BlogPost>("/admin/posts", jsonInit("POST", req));
}

export async function updatePost(slug: string, req: UpdatePostRequest): Promise<BlogPost> {
  return adminJSON<BlogPost>(postPath(slug), jsonInit("PUT", req));
}

export async function deletePost(slug: string): Promise<void> {
  await adminRequest(postPath(slug), { method: "DELETE" });
}

export async function uploadPhoto(blob: Blob, filename: string): Promise<string> {
  const form = new FormData();
  form.append("file", blob, filename);
  const result = await adminJSON<{ url: string }>("/admin/photos", {
    method: "POST",
    body: form,
  });
  return result.url;
}
