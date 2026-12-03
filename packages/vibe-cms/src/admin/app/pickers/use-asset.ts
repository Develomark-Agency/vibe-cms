import { useQuery } from "@tanstack/react-query";
import { useAdmin } from "../context.tsx";

export function useAsset(id: string | undefined) {
  const { cms } = useAdmin();
  return useQuery({ queryKey: ["asset", id], enabled: Boolean(id), queryFn: () => cms.assets.get(id!), retry: false });
}
