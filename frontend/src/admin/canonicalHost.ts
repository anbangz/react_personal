const WWW_HOST = "www.anbangz.me";
const APEX_ORIGIN = "https://anbangz.me";

type LocationParts = Pick<Location, "hostname" | "pathname" | "search" | "hash">;

/**
 * The apex-domain URL to send the admin to when the page was opened on www, or
 * null. The API's CORS allows only the apex origin, so admin calls from www fail.
 */
export function apexRedirectUrl(location: LocationParts): string | null {
  if (location.hostname !== WWW_HOST) return null;
  return `${APEX_ORIGIN}${location.pathname}${location.search}${location.hash}`;
}
