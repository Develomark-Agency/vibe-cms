import type { AnySchema, JsonValue } from "../../../schema/types.ts";
import { describeSchema, findVariable, fitsField } from "../../../variables/index.ts";
import { Button } from "../../components/ui/button.tsx";
import { cn } from "../../lib/utils.ts";
import { useAdmin } from "../context.tsx";
import { useVariables } from "../variables/index.tsx";

/** What a bound field shows: the variable it follows and its current value, instead of an editor. */
export function BoundControl({ schema, variable, readOnly, onChange, previous }: { schema: AnySchema, variable: string, readOnly: boolean, onChange(value: JsonValue | undefined): void, previous?: JsonValue }) {
  const { config, cms } = useAdmin();
  const variables = useVariables();
  const info = findVariable(config, variable);
  const row = variables.rows.find(r => r.key === variable);
  const fits = info ? fitsField(schema, info.schema) : false;
  const shown = !info ? null
    : info.kind ? variables.resolver.format({ key: variable })
      : info.schema.type === "asset" && row?.value && typeof row.value === "object" ? null
        : row?.value === null || row?.value === undefined ? "" : typeof row.value === "object" ? "Set" : String(row.value);
  const asset = info?.schema.type === "asset" && row?.value && typeof row.value === "object" ? row.value as { asset: string } : null;
  return (
    <div className={cn("flex items-center gap-3 rounded-[10px] px-3 py-2 text-sm", info && fits ? "bg-violet-500/8 shadow-[inset_0_0_0_1px] shadow-violet-500/20" : "bg-destructive/8 shadow-[inset_0_0_0_1px] shadow-destructive/25")}>
      {asset ? <img src={cms.mediaUrl(asset.asset)} alt="" className="size-9 rounded-[6px] object-cover" /> : null}
      <div className="min-w-0 flex-1">
        <p className="truncate">
          {info ? <>Follows <span className="font-medium">{info.label}</span></> : <span className="text-destructive">Follows “{variable}”, which doesn't exist</span>}
          {info && !fits ? <span className="text-destructive">, which is {describeSchema(info.schema)} and doesn't fit here</span> : null}
        </p>
        {info && shown !== null && <p className="truncate text-xs text-muted-foreground">{shown || "Empty"}</p>}
      </div>
      {!readOnly && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          title="Stop following the variable; keep its current value here"
          // The variable's value, copied in; when it has none, what the field held before it was bound.
          onClick={() => onChange(row?.value === null || row?.value === undefined || !fits ? previous : structuredClone(row.value) as JsonValue)}
        >
          Unlink
        </Button>
      )}
    </div>
  );
}
