/** Narrow native file-pick bridge contributed by the Desktop owner. */

export {}

declare global {
  interface Window {
    /** Returns the source path selected in the native open-file dialog. */
    readonly __DSH_FILE_PICKER__?: {
      pick(): Promise<string | null>
    }
  }
}
