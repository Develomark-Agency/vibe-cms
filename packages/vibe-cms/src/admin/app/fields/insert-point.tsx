import { PlusIcon } from "lucide-react";
import type { AnySchema, JsonValue } from "../../../schema/types.ts";
import { emptyValue } from "../../../schema/validate/index.ts";
import { VariantPicker } from "./variant-picker.tsx";

/** A "+" that appears between items on hover, to insert right there. */
export function InsertPoint({ variants, disabled, onInsert, fallback }: {
  variants: readonly AnySchema[] | null,
  disabled: boolean,
  onInsert(value: JsonValue | undefined): void,
  fallback(): JsonValue | undefined
}) {
  if(disabled) return null;
  const button = (
    <button
      type="button"
      aria-label="Insert here"
      onClick={variants ? undefined : () => onInsert(fallback())}
      className="flex size-5 items-center justify-center rounded-full raised text-muted-foreground opacity-0 transition-opacity duration-150 group-hover/insert:opacity-100 focus-visible:opacity-100 data-popup-open:opacity-100"
    >
      <PlusIcon className="size-3" />
    </button>
  );
  return (
    // Sits in the 8px gap between cards, overlapping it so it doesn't push them apart.
    <div className="group/insert absolute inset-x-0 -top-[13px] z-10 flex h-[18px] items-center justify-center">
      <div aria-hidden className="absolute inset-x-6 h-px bg-foreground/15 opacity-0 transition-opacity group-hover/insert:opacity-100" />
      <span className="relative">{variants ? <VariantPicker variants={variants} onPick={index => onInsert(emptyValue(variants[index]!))} trigger={button} /> : button}</span>
    </div>
  );
}
