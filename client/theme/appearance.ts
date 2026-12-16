/** Athena appearance preference persisted in the desktop app's local storage. */
export type Appearance = 'light' | 'dark'
const STORAGE_KEY = 'athena.appearance'

/** @returns stored preference, using the light palette on first visit. */
export function savedAppearance(): Appearance {
  try { return localStorage.getItem(STORAGE_KEY) === 'dark' ? 'dark' : 'light' }
  catch { return 'light' }
}

/** @returns the palette currently applied to the document. */
export function currentAppearance(): Appearance {
  return document.documentElement.dataset.athenaTheme === 'light' ? 'light' : 'dark'
}

/** @param appearance - palette to apply to Athena and native window controls. */
export function applyAppearance(appearance: Appearance): void {
  document.documentElement.dataset.athenaTheme = appearance
  document.documentElement.dataset.dsThemeSource = appearance
  document.body.toggleAttribute('data-ds-dark-theme', appearance === 'dark')
}

/** @param appearance - explicit user preference. */
export function saveAppearance(appearance: Appearance): void {
  applyAppearance(appearance)
  try { localStorage.setItem(STORAGE_KEY, appearance) } catch { /* The current window still applies the selected palette. */ }
}
