import { ExternalLinkIcon, XIcon } from "lucide-react";
import { useContext, useState } from "react";
import { contentTypes } from "../../../config.ts";
import type { RefSchema } from "../../../schema/types.ts";
import { itemKey } from "../../../schema/validate/index.ts";
import { Button } from "../../components/ui/button.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select.tsx";
import { collectionLabel, useAdmin } from "../context.tsx";
import { fieldId, ListContext } from "../fields/index.tsx";
import { Link } from "../router.tsx";
import { DocumentPicker } from "./document-picker.tsx";
import type { PickerProps } from "./picker-props.ts";

export function RefControl({ schema, value, onChange, path, readOnly, field, doc }: PickerProps) {
  const { config } = useAdmin();
  const s = schema as RefSchema;
  const types = contentTypes(config);
  const current = s.to
    ? (typeof value === "string" && value ? { type: s.to, id: value } : null)
    : (value && typeof value === "object" ? value as { type: string, id: string } : null);
  const [pickType, setPickType] = useState(s.to ?? current?.type ?? types[0]!);
  const type = s.to ?? pickType;
  // An item of a `unique` list: the picker leaves out what the list's other items already are.
  const list = useContext(ListContext);
  const index = path.at(-1);
  const inList = list && list.path.length === path.length - 1 && list.path.every((key, i) => key === path[i]) ? list : null;
  const taken = new Set(inList?.schema.unique
    ? inList.items.filter((_, i) => i !== index).map(item => itemKey(s, item)).filter((key): key is string => key !== undefined)
    : []);

  return (
    <div className="flex flex-wrap items-center gap-2">
      {!s.to && (
        <Select
          items={types.map(t => ({ value: t, label: collectionLabel(config, t, false) }))}
          value={type}
          onValueChange={next => setPickType(next as string)}
          disabled={readOnly}
        >
          <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
          <SelectContent>{types.map(t => <SelectItem key={t} value={t}>{collectionLabel(config, t, false)}</SelectItem>)}</SelectContent>
        </Select>
      )}
      <DocumentPicker
        id={fieldId(path)}
        type={type}
        selected={current}
        readOnly={readOnly}
        invalid={field.errors.length > 0}
        source={{ type: doc.type, id: doc.id, field: path.filter(key => typeof key === "string").join("."), target: s.to ? undefined : type }}
        hidden={id => taken.has(s.to ? id : `${type}/${id}`)}
        onSelect={id => onChange(s.to ? id : { type, id })}
      />
      {current && !readOnly && (
        <Button variant="ghost" size="icon-sm" aria-label="Clear" onClick={() => onChange(undefined)}><XIcon /></Button>
      )}
      {current && (
        <Button variant="ghost" size="icon-sm" aria-label="Open" nativeButton={false} render={<Link to={`/content/${current.type}/${current.id}`} />}>
          <ExternalLinkIcon />
        </Button>
      )}
    </div>
  );
}
