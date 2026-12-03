/**
 * Who administers what on the hub: its members and their hub roles, who may manage each site, the
 * hub's site role assignments, and templates of roles copied onto new sites.
 *
 * Sites still decide what roles mean; the hub only names roles (in the token's `roles` claim) and
 * vouches for site admins (the signed `siteAdmin` claim).
 */

export { HUB_PERMISSIONS, OWNER, ADMIN, MEMBER, hubAccess, requirePermission, type HubAccess, type HubPermission } from "./hubAccess.ts";
export { hasOwner, setupToken, announceSetup, admitSignIn } from "./setup.ts";
export { listHubRoles, saveHubRole, deleteHubRole } from "./hubRoles.ts";
export { listMembers, inviteMember, updateMember, removeMember } from "./members.ts";
export { visibleSiteIds, canSeeSite, canManageSite, requireSiteManager, requireVisibleSite, siteClaims } from "./sitePermissions.ts";
export { siteRoles, type SiteRole } from "./siteRoles.ts";
export { siteAccess } from "./siteAccess.ts";
export { assign, unassign } from "./siteAssignments.ts";
export { grantSite, revokeSite, grantAdder } from "./siteGrants.ts";
export { listTemplates, saveTemplate, deleteTemplate, defaultTemplateId, type TemplateView } from "./templates.ts";
export { applyTemplate, retryTemplates } from "./applyTemplate.ts";
