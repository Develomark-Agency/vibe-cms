import { useQueryClient } from "@tanstack/react-query";
import { ShieldAlertIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../../admin/components/ui/button.tsx";
import { cn } from "../../admin/lib/utils.ts";
import type { EditorMessage, PanelMessage } from "../../admin/app/session.ts";
import { getTheme, isTheme, setTheme, subscribeTheme } from "../../admin/app/theme.ts";
import { go } from "../location.ts";
import { fetchDescriptor, PanelError, type PanelBackend, type PanelBranding } from "../backend.ts";
import { EditorShell } from "./EditorShell.tsx";
import { SiteMark } from "./SiteMark.tsx";
import { siteProblem, type LiveSite } from "./useLiveSites.ts";

/** Frames one site's editor and speaks the panel ↔ editor protocol with it. */
export function SiteFrame({ backend, branding, site, initialPath, onShortcut }: {
  backend: PanelBackend,
  branding: PanelBranding,
  site: LiveSite,
  initialPath: string,
  onShortcut(): void
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const queryClient = useQueryClient();
  const origin = new URL(site.admin).origin;
  const host = new URL(site.url).host;
  // A site the list already saw answering is framed at once; anything else is checked first, so a
  // site that's down shows as down within a second instead of after the editor's handshake times out.
  function knownUp() {
    return !!queryClient.getQueryState(["descriptor", site.id])?.data && !site.problem;
  }
  const [state, setState] = useState<"connecting" | "trouble" | "loading" | "ready" | "denied" | "unreachable">(() => knownUp() ? "loading" : site.problem ? "trouble" : "connecting");
  const [error, setError] = useState<string | null>(null);
  // Bumped by Retry: checks again from the start and reloads the frame.
  const [attempt, setAttempt] = useState(0);
  const framed = state === "loading" || state === "ready" || state === "denied" || (state === "unreachable" && error === null);
  // `ready` only means the editor's handshake began; its interface follows once its code has loaded.
  // The editor says when that has painted (`vibe:painted`); an older one that doesn't is revealed after a moment.
  const [painted, setPainted] = useState(false);
  useEffect(() => {
    if(state !== "ready") {
      setPainted(false);
      return;
    }
    const timer = setTimeout(() => setPainted(true), 2500);
    return () => clearTimeout(timer);
  }, [state, attempt]);
  const revealed = state === "ready" && painted;
  // The placeholder stays under the editor until its fade-in has finished, so the two cross-fade instead of the page flashing.
  const [shellDone, setShellDone] = useState(false);
  useEffect(() => {
    if(!revealed) {
      setShellDone(false);
      return;
    }
    const timer = setTimeout(() => setShellDone(true), 320);
    return () => clearTimeout(timer);
  }, [revealed]);
  const showShell = state === "connecting" || state === "loading" || (state === "ready" && !shellDone);
  // The src is fixed per site; later navigation happens inside the editor and is mirrored here.
  const src = useMemo(() => `${site.admin}${initialPath.startsWith("/") ? initialPath : `/${initialPath}`}`, [site.id]);

  function post(message: PanelMessage) {
    frame.current?.contentWindow?.postMessage(message, origin);
  }
  // Where the panel shows this site: the editor builds its links from it, so a new tab opens the panel.
  const base = `/s/${encodeURIComponent(site.id)}`;
  function sendAppearance() {
    post({ type: "vibe:appearance", theme: getTheme(), accent: branding.accent });
  }

  // The editor follows the panel's theme, and the panel follows changes made in the editor.
  useEffect(() => subscribeTheme(sendAppearance), [site.id, branding.accent]);
  useEffect(sendAppearance, [branding.accent]);

  // Check the site with backoff (about half a minute in all) before framing it.
  useEffect(() => {
    if(state !== "connecting" && state !== "trouble") return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    async function check(failures: number) {
      try {
        const descriptor = await fetchDescriptor(site.url);
        if(cancelled) return;
        queryClient.setQueryData(["descriptor", site.id], descriptor);
        setState("loading");
      } catch (e) {
        if(cancelled) return;
        const problem = siteProblem(e)!;
        if(problem.kind !== "offline" || failures >= CHECK_BACKOFF.length) {
          setError(problem.kind === "offline" ? `${host} isn't responding. Check that the site is running, then try again.` : problem.message);
          setState("unreachable");
          return;
        }
        // One miss can be a server mid-restart; after two, say so while we keep trying.
        if(failures >= 1) setState("trouble");
        timer = setTimeout(() => check(failures + 1), CHECK_BACKOFF[failures]);
      }
    }
    void check(0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [site.id, attempt]);

  useEffect(() => {
    if(state !== "loading") return;
    const timeout = setTimeout(() => setState(s => (s === "loading" ? "unreachable" : s)), 20_000);
    return () => clearTimeout(timeout);
  }, [state === "loading", attempt]);

  function retry() {
    setError(null);
    setState(knownUp() ? "loading" : "connecting");
    setAttempt(a => a + 1);
  }

  useEffect(() => {
    async function onMessage(event: MessageEvent) {
      if(event.origin !== origin || event.source !== frame.current?.contentWindow) return;
      const message = event.data as EditorMessage;
      switch(message?.type) {
        case "vibe:ready":
          sendAppearance();
          post({ type: "vibe:base", base });
          setState("ready");
          break;
        case "vibe:painted":
          setPainted(true);
          break;
        case "vibe:theme":
          if(isTheme(message.theme)) setTheme(message.theme);
          break;
        case "vibe:site":
          queryClient.setQueryData(["descriptor", site.id], (old: object | undefined) => old && {
            ...old,
            name: message.site.name,
            accent: message.site.accent,
            icon: message.site.icon?.url ?? null
          });
          break;
        case "vibe:needCode":
          try {
            // Codes are only ever minted for, and sent to, the framed site.
            const code = await backend.codeFor(site.id);
            if(code) post({ type: "vibe:code", code, base });
          } catch (e) {
            setError((e as Error).message);
            setState(e instanceof PanelError && e.status === 403 ? "denied" : "unreachable");
          }
          break;
        case "vibe:navigated":
          if(typeof message.path === "string" && message.path.startsWith("/")) {
            history.replaceState(null, "", `${base}${message.path}`);
          }
          break;
        case "vibe:title":
          if(typeof message.title === "string") document.title = message.title;
          break;
        case "vibe:shortcut":
          if(message.key === "mod+k") onShortcut();
          break;
        case "vibe:hub": {
          // Only ever about the framed site, with this user's own rights on the hub.
          const hub = backend.hub;
          const id = message.id;
          try {
            if(!hub) throw new Error("This panel doesn't manage people");
            let result: unknown = null;
            if(message.call === "people") {
              const access = await hub.siteAccess(site.id);
              result = { people: access.people, roles: access.roles?.map(role => role.name) ?? [], canAssign: access.canAssign, assignable: access.assignable };
            } else if(message.call === "assign") {
              await hub.assign(site.id, message.who, message.roles);
            } else if(message.call === "unassign") {
              await hub.unassign(site.id, message.principal);
            }
            post({ type: "vibe:hubResult", id, ok: true, result });
          } catch (e) {
            post({ type: "vibe:hubResult", id, ok: false, error: (e as Error).message });
          }
          break;
        }
      }
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [site.id]);

  return (
    <div className="absolute inset-0">
      {showShell && <EditorShell dashboard={initialPath === "/" || initialPath === ""} />}
      {framed && <iframe key={attempt} ref={frame} src={src} title={`${site.name} editor`} className={cn("relative size-full border-0 bg-background transition-opacity duration-300 ease-out", revealed ? "opacity-100" : "opacity-0", state === "denied" && "invisible")} allow="clipboard-write" />}
      {state === "trouble" && (
        <div className="absolute inset-0 flex items-center justify-center bg-background p-6">
          <div className="rise-in flex max-w-sm flex-col items-center gap-3 text-center">
            <SiteMark site={site} className="size-12 rounded-[10px] text-base" />
            <h2 className="font-semibold">{site.name}</h2>
            <p className="text-sm text-muted-foreground">
              Having trouble connecting to {host}. {backend.mode === "local" ? "Check that its dev server is running" : "Check that the site is online"}; this page opens it as soon as it answers.
            </p>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => go("/")}>Back to sites</Button>
              <Button variant="ghost" onClick={retry}>Try now</Button>
            </div>
          </div>
        </div>
      )}
      {(state === "denied" || state === "unreachable") && (
        <div className="absolute inset-0 flex items-center justify-center bg-background p-6">
          <div className="flex max-w-sm flex-col items-center gap-3 text-center">
            <ShieldAlertIcon className="size-8 text-muted-foreground" />
            <h2 className="font-semibold">{state === "denied" ? "No access" : "Couldn't open this site"}</h2>
            <p className="text-sm text-muted-foreground">
              {state === "denied" ? `${site.name} doesn't give your account any role. Ask an administrator of the site to add you.` : error ?? "The site's editor didn't respond."}
            </p>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => go("/")}>Back to sites</Button>
              {state === "unreachable" && <Button onClick={retry}>Try again</Button>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Waits between checks of a site that isn't answering: about 30s in all before giving up. */
const CHECK_BACKOFF = [1_000, 2_000, 4_000, 8_000, 15_000];
