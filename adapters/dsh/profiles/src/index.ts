/**
 * Athena composition plugin.
 *
 * The package's contribution is its `cordis.patch.yml` layer, which disables
 * the DSH visual rows that the Athena client's `root` registration replaces.
 * This module exists so the workspace build has a Host entry for the package;
 * no profile row mounts it, so `apply` stays empty.
 * @module @deepseek-ai/dsh-athena-app
 */

/** Stable Cordis plugin name. */
export const name = 'athena-app'

/** No runtime behavior: the composition lives in the bundle patch. */
export function apply(): void {}
