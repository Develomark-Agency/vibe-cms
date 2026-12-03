import { useContext } from "react";
import { useRouteError, type RouteObject } from "react-router";
import type { AdminPlugin } from "../../index.ts";
import { AdminContext, useAdmin, type AdminContextValue } from "../context.tsx";
import { HistoryPage } from "../history.tsx";
import { MediaPage } from "../media/index.tsx";
import { Page } from "../page.tsx";
import { Dashboard, DocumentRoute, ListPage } from "../pages.tsx";
import { ReviewPage } from "../publish/index.tsx";
import { ActivityPage } from "../activity.tsx";
import { ConnectionsPage } from "../connect.tsx";
import { RedirectsPage } from "../redirects.tsx";
import { RolesPage } from "../roles.tsx";
import { navigate, useLocation, useNavigationGuard, usePageTransitions, useParams } from "../router.tsx";
import { SiteSettingsPage } from "../settings.tsx";
import { TrashPage } from "../trash.tsx";
import { UsersPage } from "../users.tsx";
import { Allowed, useAccess } from "./access.tsx";
import { Layout } from "./layout.tsx";
import { NotFound } from "./not-found.tsx";
import { ShellContext } from "./shell-context.ts";

export function adminRoutes(plugins: Required<AdminPlugin>): RouteObject[] {
  return [{
    path: "/",
    element: <Root />,
    errorElement: <RouteError />,
    children: [
      { index: true, element: <Dashboard /> },
      { path: "content/:type", element: <ContentList /> },
      { path: "content/:type/:id", element: <ContentDocument /> },
      { path: "content/:type/:id/review", element: <ContentReview /> },
      { path: "content/:type/:id/history", element: <ContentHistory tab="versions" /> },
      { path: "content/:type/:id/activity", element: <ContentHistory tab="activity" /> },
      { path: "media", element: <Allowed when={a => a.canMedia}><MediaPage /></Allowed> },
      { path: "settings", element: <Allowed when={a => a.canSite}><SiteSettingsPage /></Allowed> },
      { path: "redirects", element: <Allowed when={a => a.canRedirects}><RedirectsPage /></Allowed> },
      { path: "users", element: <Allowed when={a => a.canManageUsers}><UsersPage /></Allowed> },
      { path: "roles", element: <Allowed when={a => a.canManageRoles}><RolesPage /></Allowed> },
      { path: "connections", element: <Allowed when={a => a.canConnect}><ConnectionsPage /></Allowed> },
      { path: "activity", element: <ActivityPage /> },
      { path: "trash", element: <Allowed when={a => a.canTrash}><TrashPage /></Allowed> },
      ...Object.entries(plugins.pages).map(([pattern, entry]): RouteObject => ({ path: pattern, element: <PluginRoute page={entry} /> })),
      { path: "*", element: <NotFound /> }
    ]
  }];
}

/** Errors in the frame itself go to the outer boundary (startAdmin); pages have their own, in Layout. */
function RouteError(): never {
  throw useRouteError();
}

function Root() {
  const shell = useContext(ShellContext)!;
  const { config, prefix, onSignOut } = shell;
  const { search } = useLocation();
  usePageTransitions();
  useNavigationGuard();
  const locale = search.get("locale") && config.locales!.includes(search.get("locale")!) ? search.get("locale")! : config.defaultLocale!;

  function setLocale(next: string) {
    const params = new URLSearchParams(location.search);
    if(next === config.defaultLocale) params.delete("locale");
    else params.set("locale", next);
    const query = params.toString();
    const path = location.pathname.slice(`${prefix}/admin`.length) || "/";
    navigate(`${path}${query ? `?${query}` : ""}`, { replace: true });
  }

  const value: AdminContextValue = { ...shell, locale, setLocale };
  return (
    <AdminContext.Provider value={value}>
      <Layout onSignOut={onSignOut} />
    </AdminContext.Provider>
  );
}

function ContentList() {
  const { type } = useParams();
  return useAccess().types.includes(type!) ? <ListPage key={type} type={type!} /> : <NotFound />;
}

function ContentDocument() {
  const { type, id } = useParams();
  return useAccess().types.includes(type!) ? <DocumentRoute type={type!} id={id!} /> : <NotFound />;
}

function ContentHistory({ tab }: { tab: "versions" | "activity" }) {
  const { type, id } = useParams();
  return useAccess().types.includes(type!) ? <HistoryPage key={`${type}/${id}`} type={type!} id={id!} tab={tab} /> : <NotFound />;
}

function ContentReview() {
  const { type, id } = useParams();
  return useAccess().types.includes(type!) ? <ReviewPage key={`${type}/${id}`} type={type!} id={id!} /> : <NotFound />;
}

function PluginRoute({ page }: { page: Required<AdminPlugin>["pages"][string] }) {
  const { cms } = useAdmin();
  const params = useParams();
  if(page.permit && !cms.can(page.permit.permission, page.permit.level)) return <NotFound />;
  const Page = page.component;
  return <PluginPage><Page cms={cms} params={params} /></PluginPage>;
}

function PluginPage({ children }: { children: React.ReactNode }) {
  return <Page>{children}</Page>;
}
