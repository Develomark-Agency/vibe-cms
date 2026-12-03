import { Button } from "../../admin/components/ui/button.tsx";
import type { PanelBranding } from "../backend.ts";

/** The first-run card: whoever opens the printed link and signs in becomes the panel's owner. */
export function SetupCard({ branding, signInUrl, token }: { branding: PanelBranding, signInUrl: string, token: string }) {
  return (
    <div className="flex h-full items-center justify-center bg-sidebar p-6">
      <div className="flex w-full max-w-md flex-col gap-5 rounded-[24px] elevated px-8 py-9">
        <span className="flex size-10 items-center justify-center rounded-[12px] raised-brand text-sm font-semibold">{branding.name.charAt(0).toUpperCase()}</span>
        <div className="space-y-2">
          <h1 className="text-xl font-medium tracking-tight">Set up {branding.name}</h1>
          <p className="text-sm text-muted-foreground">Nobody owns this panel yet. Whoever opens the setup link and signs in becomes its owner, and the link stops working.</p>
        </div>
        <Button size="lg" className="w-full" render={<a href={`${signInUrl}?setup=${encodeURIComponent(token)}&return=/`} />} nativeButton={false}>
          Sign in and become the owner
        </Button>
        <p className="text-center text-xs text-muted-foreground">Not you? Close this tab. The link was printed in the panel's logs.</p>
      </div>
    </div>
  );
}
