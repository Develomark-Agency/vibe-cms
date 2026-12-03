import { useEffect, useState, useSyncExternalStore } from "react";
import { ActivityIcon, ImageIcon, ShieldIcon, SignpostIcon, SlidersHorizontalIcon, UsersIcon } from "lucide-react";
import { Outlet } from "react-router";
import { collectionLabel, collectionSettings, useAdmin } from "../context.tsx";
import { Toaster } from "../../components/ui/sonner.tsx";
import { TipHost } from "../../components/ui/tooltip.tsx";
import { ConfirmHost } from "../confirm.tsx";
import { ErrorBoundary } from "../error-boundary.tsx";
import { MegaNav, type NavGroup, type NavItem } from "../nav.tsx";
import { closePreview, getPreview, onPreviewPick, showPreview, subscribePreview } from "../preview.ts";
import { FULLSCREEN_BELOW, PreviewWindow } from "../preview-window/index.tsx";
import { openPick, type PreviewPick } from "../reveal.ts";
import { useLocation, useNavigationSync } from "../router.tsx";
import { announcePainted, embedded, postToPanel } from "../session.ts";
import { useTheme } from "../theme.ts";
import { MetadataPromptHost } from "../upload-metadata.tsx";
import { AccountMenu } from "./account-menu.tsx";
import { allowed, useAccess } from "./access.tsx";
import { Icon } from "./icon.tsx";
import { LocaleMenu } from "./locale-menu.tsx";
import { OrgMoveBanner } from "./org-move-banner.tsx";
import { Palette } from "./palette.tsx";
import { SiteWarningsBanner } from "./site-warnings-banner.tsx";

export function Layout({ onSignOut }: { onSignOut(): void }) {
  const { config, session, plugins, locale, setLocale, cms } = useAdmin();
  const { path } = useLocation();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [theme, setTheme] = useTheme();
  const previewOpen = useSyncExternalStore(subscribePreview, () => getPreview().open);
  useNavigationSync();
  useEffect(() => (embedded ? announcePainted() : undefined), []);

  // The preview's picker: a click there opens that block or field here.
  const readable = Object.keys(config.schemas).filter(t => session.permissions.types[t]?.read);
  useEffect(() => {
    onPreviewPick(pick => {
      openPick(config, readable, path, pick as PreviewPick);
      // A full-screen preview would hide what the pick just opened.
      if(innerWidth < FULLSCREEN_BELOW) closePreview();
    });
    return () => onPreviewPick(null);
  }, [config, path, readable.join()]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const mod = event.metaKey || event.ctrlKey;
      if(mod && event.key.toLowerCase() === "k") {
        event.preventDefault();
        // Embedded, ⌘K belongs to the panel; ⌘J always opens the site's own palette.
        if(embedded) postToPanel({ type: "vibe:shortcut", key: "mod+k" });
        else setPaletteOpen(open => !open);
      }
      if(mod && event.key.toLowerCase() === "j") {
        event.preventDefault();
        setPaletteOpen(open => !open);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const { types, canTrash, canManageUsers, canManageRoles, canRedirects, canConnect } = useAccess();
  const singletons = types.filter(t => collectionSettings(config, t).singleton);
  const collections = types.filter(t => !collectionSettings(config, t).singleton);

  function active(to: string) {
    return to === "/" ? path === "/" : path === to || path.startsWith(`${to}/`);
  }

  const groups: NavGroup[] = [
    {
      key: "content",
      label: "Content",
      items: [
        ...collections.map((type): NavItem => ({
          key: `content:${type}`,
          to: `/content/${type}${locale !== config.defaultLocale ? `?locale=${locale}` : ""}`,
          label: collectionLabel(config, type),
          icon: <Icon name={collectionSettings(config, type).icon ?? "file-text"} />,
          type
        })),
        ...(session.permissions.media.read ? [{ key: "media", to: "/media", label: "Media", icon: <ImageIcon /> } satisfies NavItem] : [])
      ]
    },
    {
      key: "settings",
      label: "Settings",
      items: [
        ...(session.permissions.site ? [{ key: "site", to: "/settings", label: "Site", icon: <SlidersHorizontalIcon /> } satisfies NavItem] : []),
        ...(canRedirects ? [{ key: "redirects", to: "/redirects", label: "Redirects", icon: <SignpostIcon /> } satisfies NavItem] : []),
        ...(canManageUsers ? [{ key: "users", to: "/users", label: "Users", icon: <UsersIcon /> } satisfies NavItem] : []),
        ...(canManageRoles ? [{ key: "roles", to: "/roles", label: "Roles", icon: <ShieldIcon /> } satisfies NavItem] : []),
        { key: "activity", to: "/activity", label: "Activity", icon: <ActivityIcon /> } satisfies NavItem,
        ...singletons.map((type): NavItem => ({
          key: `content:${type}`,
          to: `/content/${type}`,
          label: collectionLabel(config, type),
          icon: <Icon name={collectionSettings(config, type).icon ?? "settings"} />,
          type
        }))
      ]
    },
    {
      key: "tools",
      label: "Tools",
      items: plugins.slots.nav!.filter(item => allowed(cms, item.permit)).map((item): NavItem => ({ key: `tool:${item.to}`, to: item.to, label: item.label, icon: <Icon name={item.icon} /> }))
    }
  ].filter(group => group.items.length > 0);

  // Embedded in the panel, the account and its theme switch already live in the panel's own bar.
  const accountMenu = !embedded || canConnect ? (
    <AccountMenu theme={theme} setTheme={setTheme} canConnect={canConnect} onSignOut={onSignOut} />
  ) : null;

  return (
    <div className="relative flex h-full min-h-0 flex-col bg-sidebar">
      <MegaNav
        groups={groups}
        isActive={active}
        onSearch={() => setPaletteOpen(true)}
        previewOpen={previewOpen}
        onPreview={() => (previewOpen ? closePreview() : void showPreview(cms))}
        trash={canTrash ? { to: "/trash" } : null}
        account={accountMenu}
      />
      {/* Flush with the window's edges (square corners at the bottom) so the scrollbar runs along the right edge instead of over a rounded corner. */}
      <main data-scroll-root className="relative z-10 flex min-h-0 w-full flex-1 flex-col overflow-y-auto bg-background md:rounded-t-[20px] md:shadow-(--shadow-card)">
        {/* Sticky inside the scrolling panel rather than fixed to the window, so it stays clear of the scrollbar, whatever its width. */}
        {/* Not on pages that aren't per language, where it would sit over their sticky actions. */}
        {config.locales!.length > 1 && path !== "/roles" && path !== "/users" && path !== "/activity" && (
          <div className="pointer-events-none sticky top-0 z-30 hidden h-0 justify-end md:flex">
            <div className="pointer-events-auto mt-2.5 mr-2.5">
              <LocaleMenu locale={locale} setLocale={setLocale} />
            </div>
          </div>
        )}
        <OrgMoveBanner />
        <SiteWarningsBanner />
        <div className="min-h-full" data-page>
          <ErrorBoundary resetKey={path}><Outlet /></ErrorBoundary>
        </div>
      </main>
      <ErrorBoundary resetKey={paletteOpen}><Palette open={paletteOpen} onOpenChange={setPaletteOpen} /></ErrorBoundary>
      <ErrorBoundary resetKey={previewOpen}><PreviewWindow /></ErrorBoundary>
      <TipHost />
      <Toaster position="bottom-right" />
      <ConfirmHost />
      <MetadataPromptHost />
    </div>
  );
}
