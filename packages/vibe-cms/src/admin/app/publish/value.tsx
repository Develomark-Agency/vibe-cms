import { useQuery } from "@tanstack/react-query";
import type { CheckedChange } from "../../../changes/index.ts";
import { plainText } from "../../../changes/text.ts";
import { documentTitle, formatDate, useAdmin } from "../context.tsx";
import { asLinkPick, LinkSummary } from "../link-picker.tsx";
import { AssetMini } from "./asset-thumb.tsx";

/** A value as its field shows it: document titles for references, thumbnails for media. */
export function Value({ change, value, single }: { change: Pick<CheckedChange, "field" | "ref">, value: unknown, single?: boolean }) {
  if(value === undefined || value === null || value === "") return <i>empty</i>;
  const field = single && change.field === "array" ? (change.ref ? "ref" : "text") : change.field;
  if(field === "ref") return <RefTitle to={change.ref} value={value} />;
  if(field === "asset") return <AssetMini value={value} />;
  if(field === "link") {
    const link = asLinkPick(value);
    return link ? <LinkSummary link={link} className="inline-flex max-w-full align-middle" /> : <>changed</>;
  }
  if(field === "boolean") return <>{value ? "Yes" : "No"}</>;
  if(field === "date" && typeof value === "string") return <>{formatDate(value)}</>;
  if(Array.isArray(value)) return <>{value.map(v => (typeof v === "string" ? v : JSON.stringify(v))).join(", ")}</>;
  if(typeof value === "object") return <>{plainText(value) ?? "changed"}</>;
  return <>{String(value)}</>;
}

function RefTitle({ to, value }: { to?: string, value: unknown }) {
  const { cms, config, locale } = useAdmin();
  const target = typeof value === "string" ? { type: to, id: value } : (value as { type?: string, id?: string });
  const doc = useQuery({
    queryKey: ["document", target.type, target.id, locale],
    enabled: Boolean(target.type && target.id),
    queryFn: () => cms.actions.documents.get({ type: target.type!, id: target.id!, locale }),
    retry: false
  });
  if(!target.type || !doc.data) return <>{target.id ?? "a document"}</>;
  return <>{documentTitle(config, target.type, doc.data.draft ?? doc.data.published)}</>;
}
