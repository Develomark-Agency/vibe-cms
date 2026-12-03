/** Preview pages are never cached or indexed; HTML pages get the preview script and renew the cookie. */
export async function decoratePreview(response: Response, prefix: string, renew: string): Promise<Response> {
  const headers = new Headers(response.headers);
  headers.set("cache-control", "no-store");
  headers.set("x-robots-tag", "noindex");
  if(!headers.get("content-type")?.includes("text/html")) return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  headers.append("set-cookie", renew);
  // Read here, inside the preview scope, so a streamed render still sees it.
  const html = await response.text();
  const tag = `<script src="${prefix}/preview.js" defer></script>`;
  const at = html.lastIndexOf("</body>");
  headers.delete("content-length");
  return new Response(at === -1 ? html + tag : html.slice(0, at) + tag + html.slice(at), { status: response.status, statusText: response.statusText, headers });
}
