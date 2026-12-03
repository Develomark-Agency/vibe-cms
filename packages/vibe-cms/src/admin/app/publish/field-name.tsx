import type { CheckedChange } from "../../../changes/index.ts";

/** "Heading", with where it is ("Blocks › Hero ›") quieter in front. */
export function FieldName({ change }: { change: CheckedChange }) {
  const label = change.label.length ? change.label : ["Document"];
  return (
    <span className="min-w-0 truncate text-sm">
      {label.length > 1 && <span className="text-muted-foreground">{label.slice(0, -1).join(" › ")} › </span>}
      <span className="font-medium">{label.at(-1)}</span>
    </span>
  );
}
