import { FileTextIcon } from "lucide-react";
import type { ComponentType } from "react";
import type { IconName } from "../../../icons.ts";
import { navIcons } from "../icons.ts";

/** Collections and plugins name an icon from this set, or pass their own component. */
export function Icon({ name, className }: { name?: IconName | ComponentType<{ className?: string }>, className?: string }) {
  if(typeof name === "function") {
    const Component = name;
    return <Component className={className} />;
  }
  const Component = (name && navIcons[name]) || FileTextIcon;
  return <Component className={className} />;
}
