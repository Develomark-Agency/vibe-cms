import { FolderOpenIcon } from "lucide-react";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../../components/ui/empty.tsx";
import { nameOf } from "./folder-paths.ts";

export function EmptyLibrary({ folder }: { folder?: string | null }) {
  return (
    <Empty className="rounded-[16px] well">
      <EmptyHeader>
        <EmptyMedia variant="icon"><FolderOpenIcon /></EmptyMedia>
        <EmptyTitle>{folder ? `${nameOf(folder)} is empty` : "No files yet"}</EmptyTitle>
        <EmptyDescription>Upload images, video and documents, or drop them here.</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}
