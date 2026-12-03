/**
 * `GET {prefix}/preview/window?path=/…`: the pop-out. The site loads in a frame filling the window,
 * so it's a framed page like the floating one (see `wantsPreview`); this page passes messages
 * between the frame and the editor that opened it, and says it's a preview, with a way out.
 */
export function previewWindowResponse(prefix: string, path: string): Response {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Draft preview</title>
<style>
  html, body { margin: 0; height: 100%; background: #fff; }
  iframe { display: block; width: 100%; height: 100%; border: 0; }
  #badge { position: fixed; left: 12px; bottom: 12px; display: flex; gap: 10px; align-items: center; padding: 6px 10px; border-radius: 999px;
    background: #18181b; color: #fafafa; font: 500 12px/1.2 system-ui, sans-serif; box-shadow: 0 4px 16px rgb(0 0 0 / .25); }
  #badge a { color: #a1a1aa; }
</style>
</head>
<body>
<iframe id="frame" title="Draft preview" src="${escapeAttribute(path)}"></iframe>
<div id="badge"><span>Draft preview</span><a id="exit" target="_top">Exit</a></div>
<script>${String.raw`(function(prefix) {
  var frame = document.getElementById("frame");
  var exit = document.getElementById("exit");
  function show(path) {
    exit.href = prefix + "/preview/exit?path=" + encodeURIComponent(path);
  }
  show(frame.getAttribute("src"));
  addEventListener("message", function(event) {
    if(event.origin !== location.origin) return;
    if(event.source === frame.contentWindow) {
      // The page reports where it is and passes keys on; the editor gets them as if from this window.
      if(event.data && event.data.type === "vibe:preview-ready") {
        show(event.data.path);
        if(event.data.title) document.title = event.data.title + " · Draft preview";
      }
      if(window.opener) window.opener.postMessage(event.data, location.origin);
    } else if(event.source === window.opener) {
      frame.contentWindow.postMessage(event.data, location.origin);
    }
  });
})`}(${JSON.stringify(prefix)});</script>
</body>
</html>`;
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" } });
}

function escapeAttribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}
