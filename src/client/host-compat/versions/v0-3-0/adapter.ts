/**
 * DSH 0.3.0 source baselines (scripts/host-source-check.mjs):
 * alpha.1 741a7ae1a55f760398cf93ae3fd9dbd97cb07e90
 * rc.1    bb6cdc38265d7e445b9ae6e18ff025cc918a9b87
 * rc.2    3c8592f5417a5cb74e52832ac656260f3a3b58ee
 * The rc.2 plugin-manager control slot does not replace settings.section.
 *
 * Paths below are relative to packages/client/ in the host checkout:
 * - ui-layout/src/client/AppFrame.tsx retains sidebar/center/rightbar ordering
 *   and data-rightbar-col. AppFrame.module.css retains handle 11, leading 15,
 *   overlay 20, drawer 71/mask 70 and open-drawer transform:none.
 * - ui-theme/src/styles/design-platform.css retains menu fill/group and sidebar
 *   wash tokens; base.css still composes the font on body.
 * - ui-primitives/src/client/MenuSurface.tsx and .module.css retain the
 *   data-menu-material root and isolated z-minus-one filtered material.
 * - ui-conversation/src/client/skeleton/ConversationSession.tsx retains header
 *   slots. ui-workspace/src/client/rows/Rows.tsx retains native leading StateDot
 *   and search-result markers. No hashed class prefix is part of these facts.
 * - ui-settings/src/client/contract/slots.ts and ui-sidebar-right/src/client/
 *   tab-registry.ts retain settings.section and register({id,kind,title,guide}).
 * - store/src/index.ts exports the client defineStore handle ({spec,create});
 *   modules/src/client/system.ts resolves exact ids before /client aliases.
 * - ui-renderer/src/client/styles/document-styles.ts keeps data-plugin/data-path.
 *
 * Host admission is WebServer auth:required with handler(req,res,peer), not a
 * webServer.admit method. Connection.admit(request) remains public; it is used
 * only without an already admitted peer. See packages/host/webserver/src/index.ts
 * and packages/client/connection/src/rpc-host.ts in the host.
 *
 * These facts keep the shared paint rules. Browser fixture checks are separate
 * from a complete host boot and native desktop composition; see
 * docs/host-adaptation.md for evidence classes and limits.
 */
import {
  BASE_HEADER_SLOT_KEYS,
  DOCKKIT_SLIDERS,
  LAYERED_MENU_SURFACE_WITH_GROUP_HEADER,
  PLUGIN_PAGE_FROST_RULE,
  panelBlurRule,
} from '../shared'
import type { HostAdapter, HostInfo } from '../types'

export function createAdapter(host: HostInfo): HostAdapter {
  return {
    id: '0.3.0-alpha.1...rc.2',
    channel: '0.3.0',
    host,
    panelFragments: () => ({ promotion: '', blur: panelBlurRule(DOCKKIT_SLIDERS) }),
    pluginPageRule: PLUGIN_PAGE_FROST_RULE,
    menus: LAYERED_MENU_SURFACE_WITH_GROUP_HEADER,
    surface: { ownsSidebarGuideSurface: true, headerSlotKeys: BASE_HEADER_SLOT_KEYS },
  }
}
