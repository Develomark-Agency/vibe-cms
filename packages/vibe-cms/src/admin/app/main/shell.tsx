import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { RouterProvider } from "react-router/dom";
import { contentTypes, type AnyConfig } from "../../../config.ts";
import type { AdminPlugin } from "../../index.ts";
import { Spinner } from "../../components/ui/spinner.tsx";
import { createAdminClient, type SessionState, type SiteInfo } from "../client.ts";
import { Delayed } from "../delayed.tsx";
import { setPreviewPrefix } from "../preview.ts";
import { createAdminRouter, navigate } from "../router.tsx";
import { getPanelAccent, subscribePanelAccent } from "../session.ts";
import { setAccent, setFavicon } from "../theme.ts";
import { Centered } from "./centered.tsx";
import { loadPlugins } from "./load-plugins.ts";
import { adminRoutes } from "./routes.tsx";
import { ShellContext } from "./shell-context.ts";

export function Shell({ config, info, session, prefix, onSignOut }: {
  config: AnyConfig,
  info: SiteInfo,
  session: SessionState,
  prefix: string,
  onSignOut(): void
}) {
  // `cms.can` reads the live session: it's renewed (and roles can change) while the editor is open.
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const cms = useMemo(() => createAdminClient(prefix, contentTypes(config), path => navigate(path), { config, permissions: () => sessionRef.current.permissions }), [prefix]);
  setPreviewPrefix(prefix);
  const [plugins, setPlugins] = useState<Required<AdminPlugin> | null>(null);
  const site = useQuery({ queryKey: ["site"], queryFn: () => cms.actions.site.get(), initialData: info.settings, staleTime: Infinity }).data;
  const panelAccent = useSyncExternalStore(subscribePanelAccent, getPanelAccent);

  useEffect(() => {
    setAccent(site.accent ?? panelAccent);
    setFavicon(site.icon?.url ?? site.favicon);
  }, [site.accent, site.icon?.url, site.favicon, panelAccent]);
  useEffect(() => {
    void loadPlugins(config, cms).then(setPlugins);
  }, [config, cms]);

  // One router per page load: routes depend only on the plugins, and permissions are checked as pages render.
  const router = useMemo(() => (plugins ? createAdminRouter(`${prefix}/admin`, plugins, () => adminRoutes(plugins)) : null), [plugins, prefix]);

  if(!plugins || !router) return <Delayed><Centered><Spinner className="size-5" /></Centered></Delayed>;
  return (
    <ShellContext.Provider value={{ config, info, site, session, cms, plugins, prefix, onSignOut }}>
      <RouterProvider router={router} />
    </ShellContext.Provider>
  );
}
