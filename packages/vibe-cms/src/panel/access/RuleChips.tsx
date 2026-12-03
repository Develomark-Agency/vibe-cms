import type { PanelRoleRules } from "../backend.ts";

const SPECIAL = new Set(["all", "publish", "write", "media", "siteSettings", "variables", "backups"]);

/** What a role's rules grant, as small chips. */
export function RuleChips({ rules }: { rules: PanelRoleRules }) {
  const chips: React.ReactNode[] = [];
  if(rules.all) return null;
  for(const [key, value] of Object.entries(rules)) {
    if(SPECIAL.has(key) || !Array.isArray(value) || !value.length) continue;
    chips.push(<span key={key} className="inline-flex items-center gap-1.5 rounded-full well px-2.5 py-0.5 text-xs"><code className="font-mono text-muted-foreground">{key === "*" ? "all types" : key}</code>{(value as string[]).join(" ")}</span>);
  }
  if(Array.isArray(rules.media)) chips.push(<span key="media" className="inline-flex items-center gap-1.5 rounded-full well px-2.5 py-0.5 text-xs"><code className="font-mono text-muted-foreground">media</code>{(rules.media as string[]).join(" ") || "none"}</span>);
  if(rules.siteSettings) chips.push(<span key="settings" className="rounded-full well px-2.5 py-0.5 text-xs">Site settings</span>);
  if(rules.variables) chips.push(<span key="variables" className="rounded-full well px-2.5 py-0.5 text-xs">Variables</span>);
  if(rules.backups) chips.push(<span key="backups" className="rounded-full well px-2.5 py-0.5 text-xs">{rules.backups === "take" ? "Takes backups" : "Takes and restores backups"}</span>);
  if(rules.publish === false) chips.push(<span key="publish" className="rounded-full well px-2.5 py-0.5 text-xs text-muted-foreground">Publishing off</span>);
  const locales = (rules.write as { locales?: string[] } | undefined)?.locales;
  if(locales?.length) chips.push(<span key="locales" className="rounded-full well px-2.5 py-0.5 text-xs">Writes in {locales.join(", ")}</span>);
  return chips.length ? <div className="mt-2 flex flex-wrap gap-1.5">{chips}</div> : null;
}
