/** Shared anchors verified on the supported host lines; adapters own decisions. */
import type { MenuSurfaceFacts } from './types'

/** The stationary wrapper; dockkit children carry its slide transform. */
export const PANEL_WRAPPER = '[data-sidebar-right-panel]'
export const DOCKKIT_SLIDERS =
  '[data-sidebar-right-panel] [data-dockkit-host="dock"],[data-sidebar-right-panel] [data-dockkit-empty]'

/** Optional third-party workbench, owned by the produced-content slider. */
export const BETTER_SIDEBAR_PANEL = '[data-dsh-bottom-panel]'

/** Public takeover markers from ApprovalCard, PlanReviewPanel and QuestionComposer.
 * Their cards may be static; applyTakeoverFrost anchors only static boxes and
 * restores only its own position write on teardown. */
export const COMPOSER_TAKEOVER_CARD =
  '[data-approval-key]>div,[data-plan-review-key]>section,[data-question-key]>section'
export const COMPOSER_TAKEOVER_EDITOR = '[data-question-key]>section textarea'
export const PANEL_SURFACES = PANEL_WRAPPER

export function panelBlurRule(selectors: string): string {
  return `${selectors}{` +
    '-webkit-backdrop-filter:var(--dsh-any-blur-panel,none);' +
    'backdrop-filter:var(--dsh-any-blur-panel,none)}'
}

/** The plugin manager renders real and loading lists as direct ul children.
 * The underlay reads settings variables because this page can live outside the
 * settings dialog. Dialog descendants must escape the local stacking context. */
export const PLUGIN_PAGE_FROST_RULE =
  '[data-plugin-panel] [data-plugin-scope]>ul,[data-plugin-panel] [data-plugin-loading]>ul{' +
  'position:relative;isolation:isolate;padding:8px;border-radius:14px}' +
  '[data-plugin-panel] [data-plugin-scope]>ul:has([role="dialog"]),' +
  '[data-plugin-panel] [data-plugin-loading]>ul:has([role="dialog"]){isolation:auto}' +
  '[data-plugin-panel] [data-plugin-scope]>ul::before,' +
  '[data-plugin-panel] [data-plugin-loading]>ul::before{' +
  'content:"";position:absolute;inset:0;z-index:-1;pointer-events:none;border-radius:inherit;' +
  'background:var(--dsh-any-bg-settings-surface,var(--dsw-alias-bg-layer-2));' +
  '-webkit-backdrop-filter:var(--dsh-any-blur-settings,none);' +
  'backdrop-filter:var(--dsh-any-blur-settings,none)}'

/** DSH 0.4 replaced the plugin manager's flat group lists with the installed
 *  workspace. Each group remains a stable section under the public scroll-list
 *  marker; dialog descendants still escape the local stacking context. */
export const PLUGIN_PAGE_WORKSPACE_FROST_RULE =
  '[data-plugin-panel] [data-plugin-scroll-list]>[data-mine-group]{' +
  'position:relative;isolation:isolate;padding:8px;border-radius:14px}' +
  '[data-plugin-panel] [data-plugin-scroll-list]>[data-mine-group]:has([role="dialog"]){' +
  'isolation:auto}' +
  '[data-plugin-panel] [data-plugin-scroll-list]>[data-mine-group]::before{' +
  'content:"";position:absolute;inset:0;z-index:-1;pointer-events:none;border-radius:inherit;' +
  'background:var(--dsh-any-bg-settings-surface,var(--dsw-alias-bg-layer-2));' +
  '-webkit-backdrop-filter:var(--dsh-any-blur-settings,none);' +
  'backdrop-filter:var(--dsh-any-blur-settings,none)}'

/** Non-MenuSurface popovers still consume this host alias. */
export const MENU_FILL_TOKEN = '--dsw-specific-menu'

/** Element-filtered surfaces such as the native dockkit tab menu. */
export function elementFrostDecl(value: string): string {
  return `-webkit-backdrop-filter:${value};backdrop-filter:${value}`
}

export const MENU_GROUP_HEADER_FILL_TOKEN = '--dsw-alias-menu-group-header-fill'

/** MenuSurface paints its material, not the root. Keep nested fixed overlays
 * outside a backdrop root by controlling the host's material filter token.
 * Sticky group headings remain part of the menu opacity group. */
export const LAYERED_MENU_SURFACE_WITH_GROUP_HEADER: MenuSurfaceFacts = {
  fillTokens: [MENU_FILL_TOKEN, '--dsw-menu-surface-fill', MENU_GROUP_HEADER_FILL_TOKEN],
  frostDecl: value => `--dsw-menu-backdrop-filter:${value}`,
}

/** Rendered data-slot anchors in ConversationSession on supported hosts. */
export const BASE_HEADER_SLOT_KEYS = [
  'conversation.session.header',
  'conversation.session.header.actions',
  'conversation.session.header.utilities',
  'conversation.session.header.corner',
  'conversation.session.header.lineage',
] as const
