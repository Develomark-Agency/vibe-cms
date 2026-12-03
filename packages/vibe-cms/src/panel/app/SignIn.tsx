import { useQuery } from "@tanstack/react-query";
import { KeyRoundIcon } from "lucide-react";
import { Button } from "../../admin/components/ui/button.tsx";
import { DEFAULT_BRANDING, type PanelBackend, type PanelBranding } from "../backend.ts";
import { PanelMark } from "./PanelMark.tsx";

export function SignIn({ backend, branding }: { backend: PanelBackend, branding: PanelBranding }) {
  const error = new URLSearchParams(location.search).get("error");
  const setup = useQuery({ queryKey: ["setup"], queryFn: () => backend.hub!.setup(), enabled: Boolean(backend.hub), retry: false });
  return (
    <div className="flex h-full items-center justify-center bg-sidebar p-6">
      <div className="flex w-full max-w-sm flex-col items-center gap-5 rounded-[24px] elevated px-8 py-10 text-center">
        {branding.icon ? <PanelMark branding={branding} className="size-12 rounded-[14px]" /> : (
          <div className="flex size-12 items-center justify-center rounded-[14px] raised-brand">
            <KeyRoundIcon className="size-5" />
          </div>
        )}
        <div className="space-y-2">
          <p className="eyebrow">{branding.name === DEFAULT_BRANDING.name ? "Panel" : branding.name}</p>
          <h1 className="text-xl font-medium tracking-tight">Sign in to your sites</h1>
          <p className="text-sm text-muted-foreground">One sign-in for every site your agency manages.</p>
        </div>
        {error && <p className="w-full rounded-[12px] bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
        {setup.data?.needsOwner && !error && (
          <p className="w-full rounded-[12px] well px-3 py-2 text-sm text-muted-foreground">This panel has no owner yet. Open the setup link printed in its logs to claim it.</p>
        )}
        <Button size="lg" className="w-full" render={<a href={`${backend.signInUrl}?return=${encodeURIComponent(location.pathname)}`} />} nativeButton={false}>
          Continue with your identity provider
        </Button>
      </div>
    </div>
  );
}
