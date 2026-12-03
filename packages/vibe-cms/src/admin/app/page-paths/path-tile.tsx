import { FileTextIcon, FilesIcon, FolderIcon, LockIcon } from "lucide-react";
import type { PathNode } from "../../../page-paths.ts";
import { cn } from "../../lib/utils.ts";

export type TileKind = "page" | "group" | "parent" | "locked" | "self";

export function tileKind(node: PathNode): TileKind {
  if(!node.page) return "group";
  return node.children.length ? "parent" : "page";
}

const tileLook: Record<TileKind, string> = {
  page: "raised text-foreground",
  self: "raised text-foreground",
  parent: "bg-foreground text-background",
  group: "border border-dashed border-foreground/30 text-muted-foreground",
  locked: "bg-foreground/[0.04] text-muted-foreground/70"
};

/** The square at the start of a row: raised for a page, dashed for a group, filled for a page with pages under it. */
export function Tile({ kind, size = "md" }: { kind: TileKind, size?: "sm" | "md" }) {
  const Icon = kind === "group" ? FolderIcon : kind === "parent" ? FilesIcon : kind === "locked" ? LockIcon : FileTextIcon;
  return (
    <span
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center",
        size === "sm" ? "size-6 rounded-[7px] [&_svg]:size-3.5" : "size-8 rounded-[9px] [&_svg]:size-4",
        tileLook[kind]
      )}
    >
      <Icon />
    </span>
  );
}
