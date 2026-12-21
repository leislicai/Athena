/**
 * Installs the Athena design tokens and the shared glyphs used by the standalone profile.
 *
 * Values live in `tokens.css`; this module only owns the tag lifecycle so the
 * stylesheet is removed with the plugin fiber instead of leaking across HMR.
 * @module @deepseek-ai/dsh-athena-client/client/theme/tokens
 */

import { ICON_SYMBOLS, type IconSymbolId } from '@deepseek-ai/dsh-client-ui-primitives'
import { applyAppearance, savedAppearance } from '../../../../client/theme/appearance.ts'
import nativeTokens from '@athena/platform/theme.css'
import tokens from '../../../../client/theme/tokens.css?inline'

const PLUGIN_CSS_ID = '@deepseek-ai/dsh-athena-client/theme/tokens.css'

// Athena does not mount the DSH theme plugin that normally supplies these symbols.
const glyphs: readonly IconSymbolId[] = [
  'dsw-icon-light-outline-regular', 'dsw-icon-dark-outline-regular',
  'dsw-icon-close-outline-regular', 'dsw-icon-chevron-left-outline-regular',
  'dsw-icon-chevron-right-outline-regular', 'dsw-icon-checklist-outline-regular',
  'dsw-icon-search-outline-regular', 'dsw-icon-compare-split-outline-regular',
  'dsw-icon-pin-outline-regular', 'dsw-icon-pin-fill-regular', 'dsw-icon-check-circle-outline-regular',
  'dsw-icon-deliver-doc-regular', 'dsw-icon-folder-open-outline-regular', 'dsw-icon-refresh-outline-regular',
  'dsw-icon-plus-outline-regular', 'dsw-icon-goal-outline-regular',
  'dsw-icon-archive-outline-regular', 'dsw-icon-archive-off-outline-regular',
  // The shared schedule manager also renders controls inside portals.
  'dsw-icon-clock-outline-regular',
  'dsw-icon-ellipsis-outline-regular', 'dsw-icon-pause-outline-regular', 'dsw-icon-play-outline-regular',
  'dsw-icon-edit-outline-regular', 'dsw-icon-trash-outline-regular', 'dsw-icon-info-outline-regular',
  'dsw-icon-chevron-down-outline-regular', 'dsw-icon-chevron-up-outline-regular',
  'dsw-icon-check-outline-regular', 'dsw-icon-warning-outline-regular',
]

function mountGlyphs() {
  const ns = 'http://www.w3.org/2000/svg'
  const sprite = document.createElementNS(ns, 'svg')
  sprite.setAttribute('aria-hidden', 'true')
  sprite.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden'
  const parser = new DOMParser()
  for (const id of glyphs) {
    if (document.getElementById(id)) continue
    const source = parser.parseFromString(ICON_SYMBOLS[id], 'image/svg+xml').documentElement
    const symbol = document.createElementNS(ns, 'symbol')
    symbol.id = id
    for (const attr of source.attributes) {
      if (attr.name !== 'xmlns') symbol.setAttribute(attr.name, attr.value)
    }
    symbol.append(...Array.from(source.childNodes, node => document.importNode(node, true)))
    sprite.append(symbol)
  }
  document.body.prepend(sprite)
  return sprite
}

/**
 * Append the token sheet to the document and return its disposer.
 * @returns disposer removing the injected style tag.
 */
export function installTokens(): () => void {
  if (typeof document === 'undefined') return () => undefined
  applyAppearance(savedAppearance())
  const tag = document.createElement('style')
  tag.dataset.plugin = '@deepseek-ai/dsh-athena-client'
  tag.dataset.pluginCss = PLUGIN_CSS_ID
  tag.textContent = nativeTokens + "\n" + tokens
  document.head.appendChild(tag)
  const sprite = mountGlyphs()
  return () => { tag.remove(); sprite.remove() }
}
