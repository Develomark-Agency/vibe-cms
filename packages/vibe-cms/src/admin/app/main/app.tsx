import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import type { AnyConfig } from "../../../config.ts";
import { Spinner } from "../../components/ui/spinner.tsx";
import { read, setUnauthorizedHandler, siteApi, type SessionState, type SiteInfo } from "../client.ts";
import { ConnectApp, takeConnectRequest } from "../connect.tsx";
import { Delayed } from "../delayed.tsx";
import { embedded, renewSession, startSession } from "../session.ts";
import { SignIn } from "../signin.tsx";
import { Centered } from "./centered.tsx";
import { Shell } from "./shell.tsx";

export function App({ config }: { config: AnyConfig }) {
  const prefix = useMemo(() => {
    const m = /^(.*)\/admin(\/|$)/.exec(location.pathname);
    return m?.[1] ?? config.prefix ?? "/_vibe";
  }, []);
  const info = useQuery({ queryKey: ["info"], // The serialized schemas are JSON Schema, which `hc`'s JSON typing can't express; `SiteInfo` keeps them precise.
    queryFn: async () => await read(await siteApi(prefix).info.$get()) as unknown as SiteInfo, staleTime: Infinity });
  const [session, setSession] = useState<SessionState | null | undefined>(undefined);
  // An agent or the CLI asking to connect: shown once the user is signed in.
  const [connect, setConnect] = useState(takeConnectRequest);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if(!info.data) return;
    startSession(info.data).then(setSession, (e: Error) => {
      setError(e.message);
      setSession(null);
    });
    setUnauthorizedHandler(() => {
      renewSession(info.data!).then(next => setSession(next), () => setSession(null));
    });
  }, [info.data]);

  if(info.isError) return <Centered><p className="text-sm text-destructive">Couldn't reach the site's API: {(info.error as Error).message}</p></Centered>;
  if(!info.data || session === undefined) return <Delayed><Centered><Spinner className="size-5" /></Centered></Delayed>;
  if(!session) {
    return <SignIn info={info.data} error={error} onSignedIn={async () => {
      setError(null);
      setSession(await startSession(info.data!));
    }} />;
  }
  if(connect && !embedded) return <ConnectApp info={info.data} session={session} id={connect} onDone={() => setConnect(null)} />;
  return <Shell config={config} info={info.data} session={session} prefix={prefix} onSignOut={() => setSession(null)} />;
}
