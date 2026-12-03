import { useQuery } from "@tanstack/react-query";
import { Spinner } from "../../admin/components/ui/spinner.tsx";
import { Delayed } from "../../admin/app/delayed.tsx";
import type { PanelBackend } from "../backend.ts";
import { SetupCard } from "../access/index.ts";
import { Shell } from "./Shell.tsx";
import { SignIn } from "./SignIn.tsx";
import { useBranding } from "./useBranding.ts";

export function Panel({ backend }: { backend: PanelBackend }) {
  const me = useQuery({ queryKey: ["me"], queryFn: () => backend.me(), retry: false });
  const branding = useBranding(backend);
  if(me.isLoading) return <Delayed><div className="flex h-full items-center justify-center"><Spinner className="size-5" /></div></Delayed>;
  if(me.isError) return <div className="flex h-full items-center justify-center text-sm text-destructive">{(me.error as Error).message}</div>;
  const setup = /^#setup=(.+)$/.exec(location.hash)?.[1];
  if(!me.data && setup && backend.signInUrl) return <SetupCard branding={branding} signInUrl={backend.signInUrl} token={decodeURIComponent(setup)} />;
  if(!me.data) return <SignIn backend={backend} branding={branding} />;
  return <Shell backend={backend} branding={branding} user={me.data} />;
}
