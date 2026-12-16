/** Resolve only credential references named by configurable model providers. */

import type { LlmConfigurableProvider } from '@deepseek-ai/dsh-llm/types'
import type { SettingsDescriptor } from '@deepseek-ai/dsh-settings'

/** @param providers - configurable routes. @param namespaces - resolved settings. @returns route credential references. */
export function modelKeyRefs(
  providers: readonly LlmConfigurableProvider[], namespaces: readonly SettingsDescriptor[],
): ReadonlyMap<string, readonly string[]> {
  return new Map(providers.map((provider) => {
    let profile: unknown = namespaces.find(namespace => namespace.ns === provider.settingsNs)?.value
    for (const part of provider.settingsPath) {
      profile = typeof profile === 'object' && profile !== null ? Reflect.get(profile, part) : undefined
    }
    const named: unknown = typeof profile === 'object' && profile !== null ? Reflect.get(profile, 'apiKeyEnv') : undefined
    const ref = typeof named === 'string' && named.length > 0 ? named
      : `${provider.provider.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_API_KEY`
    return [provider.provider, [...new Set([ref, ...provider.nativeAuth?.env ?? []])]]
  }))
}
