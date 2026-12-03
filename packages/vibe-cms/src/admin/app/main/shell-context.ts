import { createContext } from "react";
import type { AdminContextValue } from "../context.tsx";

/** What the shell knows before routing: the root route adds the locale and provides `AdminContext`. */
export const ShellContext = createContext<Omit<AdminContextValue, "locale" | "setLocale"> & { prefix: string, onSignOut(): void } | null>(null);
