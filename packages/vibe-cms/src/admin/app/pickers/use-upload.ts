import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { Asset } from "../../index.ts";
import { ApiError } from "../client.ts";
import type { DroppedFile } from "../dropped-files.ts";
import { useAdmin } from "../context.tsx";
import { chooseStripMetadata } from "../upload-metadata.tsx";

export function useUpload() {
  const { cms, site } = useAdmin();
  const queryClient = useQueryClient();
  const [uploading, setUploading] = useState(false);

  /**
   * Uploads files one after another, asking first whether to remove location and camera details
   * when any photo has them. Null when that's cancelled; the files that uploaded otherwise.
   */
  async function uploadFiles(files: Array<File | DroppedFile>, options?: Parameters<typeof cms.upload>[1], prepare?: () => Promise<unknown>, folders: string[] = []): Promise<Asset[] | null> {
    // A file from a dropped folder goes into that folder, inside `options.folder`.
    const list = files.map(f => (f instanceof File ? { file: f, folder: null } : f));
    const strip = await chooseStripMetadata(list, site.stripMetadata ?? true, folders);
    if(strip === null) return null;
    // Runs once the upload is confirmed: making a dropped folder's folders, say.
    await prepare?.();
    setUploading(true);
    const uploaded: Asset[] = [];
    try {
      for(const { file, folder } of list) {
        try {
          const into = folder ? [options?.folder, folder].filter(Boolean).join("/") : options?.folder;
          const choice = strip?.get(file);
          const asset = await cms.upload(file, { ...options, folder: into, ...(choice === undefined ? {} : { stripMetadata: choice }) });
          queryClient.setQueryData(["asset", asset.id], asset);
          uploaded.push(asset);
        } catch (error) {
          cms.toast(error instanceof ApiError ? error.message : `Couldn't upload ${file.name}`, { type: "error" });
        }
      }
      if(uploaded.length) await queryClient.invalidateQueries({ queryKey: ["assets"] });
      return uploaded;
    } finally {
      setUploading(false);
    }
  }

  /** One file; says so when its details were removed, since nothing else confirms it. */
  async function upload(file: File, options?: Parameters<typeof cms.upload>[1]): Promise<Asset | null> {
    const asset = (await uploadFiles([file], options))?.[0] ?? null;
    if(asset?.meta.metadataRemoved) cms.toast(`Removed location and camera details from ${asset.filename}`, { type: "success" });
    return asset;
  }
  return { upload, uploadFiles, uploading };
}
