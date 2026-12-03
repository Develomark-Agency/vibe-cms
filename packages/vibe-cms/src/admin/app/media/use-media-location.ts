import { navigate, useLocation } from "../router.tsx";

/** The folder and file the URL names, and a way to change either (leaving the other as it is). */
export function useMediaLocation() {
  const { search: params } = useLocation();
  const folder = params.get("folder") || null;
  const selected = params.get("file");

  function go(next: { folder?: string | null, file?: string | null }) {
    const url = new URLSearchParams();
    const nextFolder = next.folder === undefined ? folder : next.folder;
    const nextFile = next.file === undefined ? selected : next.file;
    if(nextFolder) url.set("folder", nextFolder);
    if(nextFile) url.set("file", nextFile);
    const qs = url.toString();
    navigate(`/media${qs ? `?${qs}` : ""}`, { replace: true });
  }

  return { folder, selected, go };
}

export type Go = ReturnType<typeof useMediaLocation>["go"];
