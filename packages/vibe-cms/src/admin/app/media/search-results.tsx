import { Spinner } from "../../components/ui/spinner.tsx";
import type { Asset } from "../../index.ts";
import { Delayed } from "../delayed.tsx";
import { GridFile } from "./grid-file.tsx";

export function SearchResults({ loading, assets, selected, onSelect, query }: { loading: boolean, assets: Asset[] | undefined, selected: string | null, onSelect(id: string): void, query: string }) {
  if(loading) return <Delayed><div className="flex justify-center p-8"><Spinner /></div></Delayed>;
  if(!assets?.length) return <p className="rounded-[16px] well p-6 text-sm text-muted-foreground">No files match “{query}”.</p>;
  return (
    <div className="stagger grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-3">
      {assets.map((asset, i) => (
        <GridFile key={asset.id} asset={asset} index={i} selected={selected === asset.id} onSelect={() => onSelect(asset.id)} caption={asset.folder ?? "All files"} />
      ))}
    </div>
  );
}
