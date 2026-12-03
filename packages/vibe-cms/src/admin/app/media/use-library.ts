import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MediaFolder } from "../../../handler/engine/index.ts";
import { ApiError } from "../client.ts";
import { useAdmin } from "../context.tsx";
import { parentOf } from "./folder-paths.ts";
import { notify } from "./feedback.ts";

/** What the media page needs to know about the folder tree, plus the actions that change it. */
export function useLibrary() {
  const { cms, session } = useAdmin();
  const queryClient = useQueryClient();
  const folders = useQuery({ queryKey: ["folders"], queryFn: () => cms.actions.folders.list() });
  const all = folders.data?.folders ?? [];

  function childrenOf(parent: string | null): MediaFolder[] {
    return all.filter(f => parentOf(f.path) === parent);
  }

  function itemCount(path: string): number {
    return (all.find(f => f.path === path)?.files ?? 0) + childrenOf(path).length;
  }

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: ["folders"] });
    void queryClient.invalidateQueries({ queryKey: ["assets"] });
    void queryClient.invalidateQueries({ queryKey: ["asset-detail"] });
    void queryClient.invalidateQueries({ queryKey: ["asset"] });
    void queryClient.invalidateQueries({ queryKey: ["trash"] });
  }

  async function attempt<T>(action: () => Promise<T>, success?: string): Promise<T | null> {
    try {
      const result = await action();
      if(success) notify(success, { type: "success" });
      return result;
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Something went wrong", { type: "error" });
      return null;
    } finally {
      refresh();
    }
  }

  return {
    folders: all,
    loading: folders.isLoading,
    canWrite: session.permissions.media.write,
    canDelete: session.permissions.media.delete,
    childrenOf,
    itemCount,
    refresh,
    createFolder: (path: string) => attempt(() => cms.actions.folders.create({ path })),
    moveFolder: (from: string, to: string) => attempt(() => cms.actions.folders.move({ from, to })),
    deleteFolder: (path: string) => attempt(() => cms.actions.folders.delete({ path }), "Folder deleted"),
    moveAsset: (id: string, folder: string | null) => attempt(() => cms.actions.assets.update({ id, folder })),
    renameAsset: (id: string, filename: string) => attempt(() => cms.actions.assets.update({ id, filename })),
    deleteAsset: (id: string) => attempt(() => cms.actions.assets.delete({ id }))
  };
}

export type Library = ReturnType<typeof useLibrary>;

export function useFolderFiles(folder: string | null, enabled = true) {
  const { cms } = useAdmin();
  return useQuery({
    queryKey: ["assets", { folder: folder ?? "" }],
    enabled,
    queryFn: () => cms.assets.list({ folder: folder ?? "", limit: 200 }),
    placeholderData: keepPreviousData
  });
}
