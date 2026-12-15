/**
 * Stand-in for "we could not resolve the release".
 *
 * This is a REAL case, not a theoretical one: a plain `~/.dsh` install has no
 * launcher layout, so the front-door probe finds neither a manifest nor a
 * version-shaped directory name. It must not degrade into a guessed channel —
 * a wrong guess silently restyles the window.
 *
 * Only supported public markers are used: absent dockkit children leave panel
 * blur inert. No speculative geometry or root menu filter is installed.
 *
 * @module
 */
import {
  BASE_HEADER_SLOT_KEYS,
  DOCKKIT_SLIDERS,
  PLUGIN_PAGE_FROST_RULE,
  LAYERED_MENU_SURFACE_WITH_GROUP_HEADER,
  panelBlurRule,
} from '../shared'
import type { HostAdapter, HostInfo, PanelFragments } from '../types'

function panelFragments(): PanelFragments {
  return {
    promotion: '',
    blur: panelBlurRule(DOCKKIT_SLIDERS),
  }
}

export function createAdapter(host: HostInfo): HostAdapter {
  return {
    id: 'unknown',
    channel: 'unknown',
    host,
    panelFragments,
    // Unlike the panel arms this needs no DOM gate: the page's own
    // `[data-plugin-panel]` prefix IS the test, so on a release with no plugin
    // manager the rule is simply inert. No `:has()` cost either.
    pluginPageRule: PLUGIN_PAGE_FROST_RULE,
    menus: LAYERED_MENU_SURFACE_WITH_GROUP_HEADER,
    surface: {
      // Asserting `true` here would withdraw the plugin's sidebar page on a host
      // that may not have an appearance page of its own — a missing page is worse
      // than a duplicate, and the duplicate is what the resolved adapters prevent.
      ownsSidebarGuideSurface: false,
      headerSlotKeys: BASE_HEADER_SLOT_KEYS,
    },
  }
}
