/**
 * DSH 0.4.1-alpha.2 source baseline:
 * 361c7c02f1cdfd9afb63042cbbdf7f909d127754
 *
 * Public client services, module ids, settings/sidebar slots, header anchors,
 * layout order, z-index ladder, MenuSurface material layer, theme tokens and
 * owner-only write admission retain the 0.4.0 contract. Search result rows
 * moved into SearchResultItem.tsx, but keep the same semantic class names,
 * leading slot and StateDot structure used by task highlighting. The plugin
 * manager workspace markers also remain unchanged.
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
    id: '0.4.1-alpha.2',
    channel: '0.4.1',
    host,
    panelFragments: () => ({ promotion: '', blur: panelBlurRule(DOCKKIT_SLIDERS) }),
    pluginPageRule: PLUGIN_PAGE_WORKSPACE_FROST_RULE,
    menus: LAYERED_MENU_SURFACE_WITH_GROUP_HEADER,
    surface: { ownsSidebarGuideSurface: true, headerSlotKeys: BASE_HEADER_SLOT_KEYS },
  }
}
