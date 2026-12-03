import { Trash2Icon } from "lucide-react";
import type { BranchChanges } from "../../../handler/engine/index.ts";
import type { Via } from "../../../handler/activity.ts";
import { Button } from "../../components/ui/button.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../components/ui/tooltip.tsx";
import { VIA_LABELS } from "../via.ts";
import { formatDate, formatRelative } from "../context.tsx";
import { PersonFace, type FacePerson } from "../person.tsx";
import { askConfirm } from "../confirm.tsx";

/** Someone whose changes are in the review: who, where from and when, and a way to discard what they changed. */
export function PersonRow({ branch, name, face, onDiscard }: { branch: BranchChanges, name: string, face: FacePerson, onDiscard?: () => Promise<void> }) {
  const via = branch.via !== "ui" ? `${VIA_LABELS[branch.via as Via] ?? branch.via} · ` : "";
  return (
    <li className="group/person -mx-1.5 flex items-center gap-2.5 rounded-[10px] px-1.5 py-1 hover:bg-foreground/[0.04]">
      <PersonFace {...face} className="ring-0" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm">{name}</span>
        <span className="truncate text-xs text-muted-foreground" title={formatDate(branch.updatedAt)}>{via}{formatRelative(branch.updatedAt)}</span>
      </span>
      {onDiscard && (
        <Tooltip>
          <TooltipTrigger render={
            <Button variant="ghost" size="icon-xs" aria-label={`Discard ${name === "You" ? "your" : `${name}'s`} changes`}
              className="text-muted-foreground opacity-60 group-hover/person:opacity-100 focus-visible:opacity-100"
              onClick={async () => {
                const ok = await askConfirm({
                  title: name === "You" ? "Discard your changes?" : `Discard ${name}'s changes?`,
                  description: "These unpublished changes to the document are thrown away. This can't be undone.",
                  action: "Discard",
                  destructive: true
                });
                if(ok) await onDiscard();
              }}>
              <Trash2Icon />
            </Button>
          } />
          <TooltipContent>Discard {name === "You" ? "your" : "their"} changes</TooltipContent>
        </Tooltip>
      )}
    </li>
  );
}
