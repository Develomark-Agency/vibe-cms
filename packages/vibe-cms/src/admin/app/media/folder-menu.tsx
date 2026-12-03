import { FolderInputIcon, FolderOpenIcon, FolderPlusIcon, MoreHorizontalIcon, PencilIcon, Trash2Icon } from "lucide-react";
import { Button } from "../../components/ui/button.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../../components/ui/dropdown-menu.tsx";
import { cn } from "../../lib/utils.ts";
import { nameOf } from "./folder-paths.ts";
import type { FolderActions } from "./use-drop-target.ts";
import type { Library } from "./use-library.ts";

export function FolderMenu({ path, library, actions, className }: { path: string, library: Library, actions: FolderActions, className?: string }) {
  if(!library.canWrite && !library.canDelete) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={
        <Button variant="ghost" size="icon-xs" aria-label={`Actions for ${nameOf(path)}`} className={cn("shrink-0 items-center justify-center", className)} onClick={e => e.stopPropagation()}>
          <MoreHorizontalIcon />
        </Button>
      } />
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuGroup>
          <DropdownMenuItem onClick={() => actions.open(path)}><FolderOpenIcon /> Open</DropdownMenuItem>
          {library.canWrite && (
            <>
              <DropdownMenuItem onClick={() => actions.newFolder(path)}><FolderPlusIcon /> New folder inside</DropdownMenuItem>
              <DropdownMenuItem onClick={() => actions.rename(path)}><PencilIcon /> Rename…</DropdownMenuItem>
              <DropdownMenuItem onClick={() => actions.move(path)}><FolderInputIcon /> Move to…</DropdownMenuItem>
            </>
          )}
        </DropdownMenuGroup>
        {library.canDelete && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" disabled={library.itemCount(path) > 0} onClick={() => actions.remove(path)}>
              <Trash2Icon /> {library.itemCount(path) > 0 ? "Delete (empty it first)" : "Delete"}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
