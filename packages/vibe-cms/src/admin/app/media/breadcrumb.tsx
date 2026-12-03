import { ChevronRightIcon } from "lucide-react";
import { cn } from "../../lib/utils.ts";
import { CollapsedPath } from "../collapsed-path.tsx";
import { useAdmin } from "../context.tsx";
import { useDropTarget, type FolderActions } from "./use-drop-target.ts";

export function Breadcrumb({ folder, onOpen, onDrop }: { folder: string | null, onOpen(path: string | null): void, onDrop: FolderActions["dropInto"] }) {
  const { session } = useAdmin();
  const segments = folder ? folder.split("/") : [];
  const crumbs: Array<{ path: string | null, label: string }> = [
    { path: null, label: "All files" },
    ...segments.map((label, i) => ({ path: segments.slice(0, i + 1).join("/"), label }))
  ];
  return (
    <nav aria-label="Folder" className="-ml-1.5 min-w-0 text-sm text-muted-foreground">
      {/* One line; a deep path folds its middle into "…", which lists the folders it hides. */}
      <CollapsedPath
        items={crumbs}
        label={crumb => crumb.label}
        separator={<ChevronRightIcon className="mx-0.5 size-3.5 opacity-50" />}
        onOpen={crumb => onOpen(crumb.path)}
        renderItem={(crumb, current) => <Crumb crumb={crumb} current={current} onOpen={onOpen} onDrop={onDrop} canDrop={session.permissions.media.write} />}
      />
    </nav>
  );
}

export function Crumb({ crumb, current, onOpen, onDrop, canDrop }: {
  crumb: { path: string | null, label: string },
  current: boolean,
  onOpen(path: string | null): void,
  onDrop: FolderActions["dropInto"],
  canDrop: boolean
}) {
  const drop = useDropTarget(crumb.path, onDrop, canDrop);
  return (
    <button
      type="button"
      {...drop.props}
      onClick={() => onOpen(crumb.path)}
      aria-current={current ? "location" : undefined}
      className={cn(
        "max-w-48 min-w-0 truncate rounded-[8px] px-1.5 py-0.5 transition-colors hover:bg-foreground/[0.05] hover:text-foreground",
        current && "font-medium text-foreground",
        drop.over && "bg-foreground/[0.08] text-foreground"
      )}
    >
      {crumb.label}
    </button>
  );
}
