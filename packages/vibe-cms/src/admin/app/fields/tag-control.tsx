import { XIcon } from "lucide-react";
import { useState } from "react";
import type { AnySchema, ArraySchema, TextSchema } from "../../../schema/types.ts";
import { Badge } from "../../components/ui/badge.tsx";
import type { ControlProps } from "./builtin-control.tsx";
import { fieldId } from "./field-paths.ts";
import { unwrap } from "./unwrap.ts";

/** `v.array(v.text())` edits as tags. */
export function isTagList(schema: AnySchema): boolean {
  if(schema.type !== "array") return false;
  const item = unwrap((schema as ArraySchema).item);
  return item.type === "text" && !(item as TextSchema).multiline && !item.widget;
}

export function TagControl({ value, onChange, path, readOnly }: ControlProps) {
  const tags = Array.isArray(value) ? (value as string[]) : [];
  const [draft, setDraft] = useState("");
  function add(text: string) {
    const parts = text.split(",").map(t => t.trim()).filter(t => t && !tags.includes(t));
    if(parts.length) onChange([...tags, ...parts]);
    setDraft("");
  }
  return (
    <div className="flex min-h-8 flex-wrap items-center gap-1 rounded-[10px] well p-1 focus-within:ring-3 focus-within:ring-ring/50">
      {tags.map(tag => (
        <Badge key={tag} variant="secondary" className="h-6 gap-1 rounded-[6px] border-0 pr-1 raised text-foreground">
          {tag}
          {!readOnly && (
            <button type="button" aria-label={`Remove ${tag}`} className="rounded-sm opacity-60 hover:opacity-100" onClick={() => onChange(tags.filter(t => t !== tag))}>
              <XIcon className="size-3" />
            </button>
          )}
        </Badge>
      ))}
      {!readOnly && (
        <input
          id={fieldId(path)}
          value={draft}
          placeholder={tags.length ? "" : "Type and press Enter"}
          className="min-w-24 flex-1 bg-transparent px-1.5 text-sm outline-none placeholder:text-muted-foreground"
          onChange={e => (e.target.value.includes(",") ? add(e.target.value) : setDraft(e.target.value))}
          onBlur={() => draft && add(draft)}
          onKeyDown={e => {
            if(e.key === "Enter") {
              e.preventDefault();
              add(draft);
            } else if(e.key === "Backspace" && !draft && tags.length) {
              onChange(tags.slice(0, -1));
            }
          }}
        />
      )}
    </div>
  );
}
