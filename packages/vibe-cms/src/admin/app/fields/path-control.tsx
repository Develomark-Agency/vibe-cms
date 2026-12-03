import { useContext } from "react";
import { pagesType } from "../../../config.ts";
import { titleField, useAdmin } from "../context.tsx";
import { PathField } from "../page-paths/index.tsx";
import type { ControlProps } from "./builtin-control.tsx";
import { PublishedValueContext } from "./document-values.tsx";
import { fieldId } from "./field-paths.ts";
import { PlainTextControl } from "./plain-text-control.tsx";
import { useFormValue } from "./useFormValue.ts";

/** The pages collection's `path`: suggestions, checks as you type, and the Place page dialog. Other path fields stay plain. */
export function PathControl(props: ControlProps) {
  const { config } = useAdmin();
  const form = useFormValue();
  const published = useContext(PublishedValueContext);
  if(props.doc.type !== pagesType(config) || props.path.length !== 1) return <PlainTextControl {...props} />;
  const title = titleField(config, props.doc.type);
  const live = typeof published?.[String(props.path[0])] === "string" ? published[String(props.path[0])] as string : null;
  return (
    <PathField
      id={fieldId(props.path)}
      value={typeof props.value === "string" ? props.value : ""}
      onChange={next => props.onChange(props.optional && next === "" ? undefined : next)}
      readOnly={props.readOnly}
      invalid={props.field.errors.length > 0}
      self={props.doc.id}
      live={live}
      title={title && typeof form?.[title] === "string" ? form[title] as string : ""}
    />
  );
}
