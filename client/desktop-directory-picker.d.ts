/** Existing narrow Desktop bridge for selecting an attached library folder. */

export {}

declare global {
  interface Window {
    readonly __DSH_DIRECTORY_PICKER__?: {
      pick(): Promise<string | null>
      pickForLibrary?(): Promise<string | null>
    }
  }
}
