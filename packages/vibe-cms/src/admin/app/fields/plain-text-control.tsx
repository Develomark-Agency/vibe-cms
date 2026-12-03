import type { TextSchema } from "../../../schema/types.ts";
import { Input } from "../../components/ui/input.tsx";
import { Textarea } from "../../components/ui/textarea.tsx";
import { cn } from "../../lib/utils.ts";
import { SectionLinksWarning } from "../section-links.tsx";
import type { ControlProps } from "./builtin-control.tsx";
import { fieldId } from "./field-paths.ts";
import { SlugHelper } from "./slug-helper.tsx";

export function PlainTextControl({ schema, value, onChange, path, readOnly, optional, field }: ControlProps) {
  const s = schema as TextSchema;
  const text = typeof value === "string" ? value : "";
  const multiline = s.multiline || (s.max ?? 0) > 200;
  function change(next: string) {
    onChange(optional && next === "" ? undefined : next);
  }
  const counter = s.max ? (
    <span className={cn("pointer-events-none absolute right-2.5 bottom-2 text-[11px] tabular-nums text-muted-foreground", text.length > s.max && "text-destructive")}>
      {text.length}/{s.max}
    </span>
  ) : null;
  if(multiline) {
    return (
      <div className="relative">
        <Textarea id={fieldId(path)} value={text} readOnly={readOnly} aria-invalid={field.errors.length > 0} onChange={e => change(e.target.value)} className="min-h-24 pb-6" />
        {counter}
      </div>
    );
  }
  return (
    <div className="relative">
      <Input
        id={fieldId(path)}
        value={text}
        readOnly={readOnly}
        aria-invalid={field.errors.length > 0}
        type={s.format === "email" ? "email" : s.format === "url" ? "url" : "text"}
        // A block's Section ID shows the ID it gets when left empty.
        placeholder={typeof s.section === "string" ? s.section : undefined}
        onChange={e => change(e.target.value)}
        className={cn(s.max && "pr-16", s.format === "slug" && "font-mono text-[13px]")}
      />
      {counter && <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-[11px] tabular-nums text-muted-foreground">{text.length}/{s.max}</span>}
      {s.format === "slug" && !readOnly && s.section === undefined ? <SlugHelper path={path} current={text} onChange={change} /> : null}
      {s.section !== undefined ? <SectionLinksWarning path={path} /> : null}
    </div>
  );
}
