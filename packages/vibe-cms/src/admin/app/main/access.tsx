import type { ReactNode } from "react";
import type { AdminPermit, AdminClient } from "../../index.ts";
import { useAdmin } from "../context.tsx";
import { NotFound } from "./not-found.tsx";

/** What the signed-in user can open, beyond reading content types. */
export function useAccess() {
  const { config, session, info } = useAdmin();
  const types = Object.keys(config.schemas).filter(t => session.permissions.types[t]?.read);
  return {
    types,
    canMedia: session.permissions.media.read,
    canSite: session.permissions.site,
    canRedirects: session.permissions.redirects === true,
    canTrash: session.permissions.media.delete || types.some(t => session.permissions.types[t]?.delete),
    // In development nobody signs in for real. Org sites show who the hub signed in, read only.
    canManageUsers: session.permissions.users && !info.dev,
    canManageRoles: session.permissions.roles,
    // Agents and the CLI connect to the site itself only when it signs people in itself.
    canConnect: info.signIn !== "hub" && !info.dev
  };
}

export type Access = ReturnType<typeof useAccess>;

export function Allowed({ when, children }: { when(access: Access): boolean, children: ReactNode }) {
  return when(useAccess()) ? children : <NotFound />;
}

/** Whether an editor page, nav link or command's permit (already named in full) lets this person see it. */
export function allowed(cms: AdminClient, permit: AdminPermit | undefined): boolean {
  return !permit || cms.can(permit.permission, permit.level);
}
