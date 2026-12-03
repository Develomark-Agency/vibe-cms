import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { setAccent, setFavicon } from "../../admin/app/theme.ts";
import { DEFAULT_BRANDING, type PanelBackend, type PanelBranding } from "../backend.ts";

export function useBranding(backend: PanelBackend): PanelBranding {
  const branding = useQuery({ queryKey: ["branding"], queryFn: () => backend.branding(), staleTime: Infinity }).data ?? DEFAULT_BRANDING;
  useEffect(() => {
    setAccent(branding.accent);
    setFavicon(branding.icon);
  }, [branding.accent, branding.icon]);
  return branding;
}
