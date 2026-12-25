/**
 * DSH 0.4.0-alpha.1 source baseline:
 * e018ed8b99eca2bef24dcd5299146e4e9ab002c4
 *
 * The public client services, module ids, settings/sidebar slots, header slot
 * anchors, layout order, z-index ladder, MenuSurface material layer and theme
 * tokens retain the 0.3 contract. The plugin manager moved from flat
 * data-plugin-scope/loading lists to the installed workspace rooted at
 * data-plugin-scroll-list, with one data-mine-group section per group.
 *
 * WebServer still admits the request before calling a route handler. In 0.4
 * the admitted Peer carries principal; writes additionally require
 * principal.kind === 'owner' in src/index.ts.
 */
import {
  BASE_HEADER_SLOT_KEYS,
  DOCKKIT_SLIDERS,
  LAYERED_MENU_SURFACE_WITH_GROUP_HEADER,
  PLUGIN_PAGE_WORKSPACE_FROST_RULE,
  panelBlurRule,
} from '../shared'
import type { HostAdapter, HostInfo } from '../types'

export function createAdapter(host: HostInfo): HostAdapter {
  return {
    id: '0.4.0-alpha.1',
    channel: '0.4.0',
    host,
    panelFragments: () => ({ promotion: '', blur: panelBlurRule(DOCKKIT_SLIDERS) }),
    pluginPageRule: PLUGIN_PAGE_WORKSPACE_FROST_RULE,
    menus: LAYERED_MENU_SURFACE_WITH_GROUP_HEADER,
    surface: { ownsSidebarGuideSurface: true, headerSlotKeys: BASE_HEADER_SLOT_KEYS },
  }
}
