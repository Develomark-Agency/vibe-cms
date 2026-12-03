import type { AnyConfig } from "../../../config.ts";
import { collectDescriptors, IMPL, loadLazy } from "../../../descriptor.ts";
import type { AdminPermit, AdminPlugin, AdminPluginFactory, AdminClient, NavItem as NavLink } from "../../index.ts";

export async function loadPlugins(config: AnyConfig, cms: AdminClient): Promise<Required<AdminPlugin>> {
  const merged: Required<AdminPlugin> = {
    widgets: {},
    pages: {},
    slots: { nav: [], "document.sidebar": [], "document.actions": [], "list.columns": [], "list.filters": [] },
    fieldDecorators: [],
    commands: []
  };
  const { plugins } = collectDescriptors(config);
  for(const plugin of plugins) {
    const admin = plugin[IMPL].admin;
    if(!admin) continue;
    try {
      const factory = await loadLazy(admin) as AdminPluginFactory;
      const result = factory({ cms });
      // Permits name the plugin's own permissions; merged, they're named in full (`stats.reports`), as `cms.can` takes them.
      const name = plugin.name;
      function qualify<T extends { permit?: AdminPermit }>(item: T): T {
        if(!item.permit) return item;
        const permit = { ...item.permit, permission: `${name}.${item.permit.permission}` };
        // Throws for a permission the plugin doesn't declare, so the mistake shows when the editor loads.
        cms.can(permit.permission, permit.level);
        return { ...item, permit };
      }
      Object.assign(merged.widgets, result.widgets);
      for(const [path, page] of Object.entries(result.pages ?? {})) merged.pages[`/p/${plugin.name}${path}`] = qualify(page);
      for(const [slot, items] of Object.entries(result.slots ?? {})) {
        const list = merged.slots[slot as keyof typeof merged.slots] as unknown[];
        list.push(...(items as unknown[]).map(item => (slot === "nav" ? qualify({ ...(item as NavLink), to: `/p/${plugin.name}${(item as NavLink).to}` }) : item)));
      }
      merged.fieldDecorators.push(...result.fieldDecorators ?? []);
      merged.commands.push(...(result.commands ?? []).map(qualify));
    } catch (error) {
      console.error(`vibe-cms: admin entry for plugin "${plugin.name}" failed to load`, error);
    }
  }
  return merged;
}
