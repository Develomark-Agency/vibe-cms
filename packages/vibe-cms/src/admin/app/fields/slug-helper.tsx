import type { Path } from "../../../schema/validate/index.ts";
import { useFormValue } from "./useFormValue.ts";

/** Offers to derive a slug from the document's title. */
export function SlugHelper({ path, current, onChange }: { path: Path, current: string, onChange(value: string): void }) {
  const form = useFormValue();
  const title = typeof form?.title === "string" ? form.title : typeof form?.name === "string" ? form.name : "";
  const slug = slugify(title);
  if(path.length !== 1 || !slug || slug === current) return null;
  return (
    <button type="button" className="mt-1.5 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline" onClick={() => onChange(slug)}>
      Generate from title: <span className="font-mono">{slug}</span>
    </button>
  );
}

export function slugify(input: string): string {
  return input.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}
