import { cn } from "../../admin/lib/utils.ts";
import type { PanelBranding } from "../backend.ts";

/** The agency's logo, else the first letter of its name on the accent. */
export function PanelMark({ branding, className }: { branding: PanelBranding, className?: string }) {
  if(branding.icon) return <img src={branding.icon} alt="" className={cn("aspect-square shrink-0 object-cover", className)} />;
  return <span className={cn("flex aspect-square shrink-0 items-center justify-center raised-brand font-semibold", className)}>{branding.name.charAt(0).toLowerCase()}</span>;
}
