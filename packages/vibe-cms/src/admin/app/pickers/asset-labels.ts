import type { Asset } from "../../index.ts";

export function formatBytes(bytes: number): string {
  if(bytes >= 1e9) return `${+(bytes / 1e9).toFixed(1)} GB`;
  if(bytes >= 1e6) return `${+(bytes / 1e6).toFixed(1)} MB`;
  if(bytes >= 1e3) return `${+(bytes / 1e3).toFixed(0)} KB`;
  return `${bytes} B`;
}

export function describeAsset(asset: Asset): string {
  // The extension reads better than the MIME subtype ("TXT", not "PLAIN"; "SVG", not "SVG+XML").
  const extension = /\.([a-z0-9]{1,6})$/i.exec(asset.filename)?.[1];
  const parts = [(extension ?? asset.mime.split("/")[1] ?? asset.mime).toUpperCase(), formatBytes(asset.size)];
  if(asset.meta.width && asset.meta.height) parts.push(`${asset.meta.width}×${asset.meta.height}`);
  if(asset.meta.duration) parts.push(`${Math.round(asset.meta.duration)}s`);
  return parts.join(" · ");
}

export type Focal = { x: number, y: number };

export const CENTER: Focal = { x: 0.5, y: 0.5 };

/** `"40%, 60%"`, or "Center". */
export function focalLabel(focal: Focal | undefined): string {
  if(!focal || (focal.x === 0.5 && focal.y === 0.5)) return "Center";
  return `${Math.round(focal.x * 100)}%, ${Math.round(focal.y * 100)}%`;
}
