export const PREVIEW_COOKIE = "vibe_preview";
/** Seconds a preview cookie lasts; each preview page renews it, so it only outlives an open preview by this much. */
export const PREVIEW_TTL = 60 * 60;

/**
 * Whether a request carrying the cookie should render drafts. Only pages loaded in a frame do: the
 * editor's floating window, and the pop-out's window page. A page opened in a tab of its own
 * (`Sec-Fetch-Dest: document`) is the live site, whatever cookie the browser holds. Browsers that
 * don't send the header (older than Safari 16.4) get the preview wherever the cookie goes.
 */
export function wantsPreview(request: Request): boolean {
  return request.headers.get("sec-fetch-dest") !== "document";
}

/** Only paths on this site: `/x`, never `//host` or a full URL. */
export function safePath(path: string | null): string {
  return path && /^\/(?![/\\])/.test(path) ? path : "/";
}

/**
 * The cookie for a preview session. Over HTTPS it's `SameSite=None; Partitioned`, so it works in the
 * editor's frame inside a panel on another site (partitioned to that panel); over plain HTTP (local
 * development, where panel and site are the same site) `Lax` is enough.
 */
export function previewCookie(value: string, maxAge: number, secure: boolean): string {
  const attributes = secure ? "SameSite=None; Secure; Partitioned" : "SameSite=Lax";
  return `${PREVIEW_COOKIE}=${value}; Path=/; HttpOnly; Max-Age=${maxAge}; ${attributes}`;
}
