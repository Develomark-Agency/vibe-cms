import { useContext } from "react";
import { FormValueContext } from "./document-values.tsx";

export function useFormValue() {
  return useContext(FormValueContext);
}
