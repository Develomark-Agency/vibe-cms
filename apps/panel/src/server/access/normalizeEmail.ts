import { PanelError } from "vibe-cms/panel";

export function normalizeEmail(value: unknown): string {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new PanelError(400, "Expected an email address");
  return email;
}
