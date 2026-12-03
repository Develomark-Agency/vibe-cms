import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { isClaimLink, type PanelBackend } from "../backend.ts";
import { go } from "../location.ts";

export function useAddSite(backend: PanelBackend, url: string, onAdded: () => void, templateId?: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    // A claim link attaches a site that doesn't belong to an org yet; an address adds one that does.
    mutationFn: () => (isClaimLink(url) && backend.attachSite ? backend.attachSite(url.trim(), templateId) : backend.addSite(url.trim(), templateId)),
    onSuccess: site => {
      void queryClient.invalidateQueries({ queryKey: ["sites"] });
      onAdded();
      const template = site.template;
      const verb = isClaimLink(url) ? "Attached" : "Added";
      if(template?.state === "pending") toast.warning(`${verb} ${site.name}. Its starting roles will be written once the site can be reached.`);
      else if(template?.state === "failed") toast.error(`${verb} ${site.name}, but its starting roles couldn't be written: ${template.error}`);
      else if(template?.skipped.length) toast.success(`${verb} ${site.name}. ${template.skipped.length} ${template.skipped.length === 1 ? "rule" : "rules"} skipped: ${template.skipped.join("; ")}`);
      else toast.success(`${verb} ${site.name}`);
      go(`/s/${encodeURIComponent(site.id)}/`);
    }
  });
}
