/** Desktop folder picker bridge used by Settings and the library. */

/**
 * Open the Desktop folder picker.
 * @returns the chosen folder, or null when the dialog was cancelled.
 * @throws when the page runs without the Desktop bridge, so the caller can report that no picker could be opened.
 */
export function pickDirectory(): Promise<string | null> {
  const picker = window.__DSH_DIRECTORY_PICKER__
  return picker === undefined ? Promise.reject(new Error('directory picker unavailable')) : picker.pick()
}

/** On macOS, show files for orientation while choosing the folder to connect. */
export function pickLibraryFolder(): Promise<string | null> {
  const picker = window.__DSH_DIRECTORY_PICKER__
  return picker?.pickForLibrary === undefined ? pickDirectory() : picker.pickForLibrary()
}
