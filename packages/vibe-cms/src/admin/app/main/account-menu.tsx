import { LogOutIcon, MonitorIcon, MoonIcon, PlugIcon, SunIcon } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from "../../components/ui/dropdown-menu.tsx";
import { useAdmin } from "../context.tsx";
import { navigate } from "../router.tsx";
import { embedded, signOut } from "../session.ts";
import type { Theme } from "../theme.ts";

/** The signed-in user: theme, connected apps, sign out. Only where the panel isn't already offering them. */
export function AccountMenu({ theme, setTheme, canConnect, onSignOut }: { theme: Theme, setTheme(theme: Theme): void, canConnect: boolean, onSignOut(): void }) {
  const { session, info } = useAdmin();
  const name = session.user.name ?? session.user.email ?? "Account";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={
        <button type="button" aria-label={name} title={info.dev && !embedded ? "Development mode: signed in without an identity provider" : name} className="ml-1 flex size-9 shrink-0 items-center justify-center rounded-full bg-foreground/[0.07] text-xs font-medium outline-none transition-[background-color,scale] duration-150 hover:bg-foreground/[0.12] focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.96]">
          {name.charAt(0).toUpperCase()}
        </button>
      } />
      <DropdownMenuContent side="bottom" align="end" className="w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="truncate">{session.user.email ?? session.user.sub}</DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>{theme === "dark" ? <MoonIcon /> : theme === "light" ? <SunIcon /> : <MonitorIcon />} Theme</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuRadioGroup value={theme} onValueChange={next => setTheme(next as Theme)}>
              <DropdownMenuRadioItem value="light">Light</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="dark">Dark</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="system">System</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        {canConnect && (
          <DropdownMenuItem onClick={() => navigate("/connections")}><PlugIcon /> Connected apps</DropdownMenuItem>
        )}
        {!embedded && !info.dev && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={async () => {
              await signOut(info.prefix);
              onSignOut();
            }}><LogOutIcon /> Sign out</DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
