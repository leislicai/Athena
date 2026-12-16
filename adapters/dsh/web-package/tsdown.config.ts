import { resolve } from 'node:path'
import { clientBundle } from '../../packages/client/tsdown.client.ts'
import previewBundle from '../../packages/client/ui-sidebar-documentpreview/tsdown.config.ts'
import type { UserConfig } from 'tsdown'

/** Keep the upstream workers, PDF font assets and license banners with their lazy chunks.
 * Only Athena registers a client factory. The DSH sidebar shell is never mounted. */
export default (options: Parameters<typeof previewBundle>[0]): UserConfig[] => {
  const original = clientBundle(import.meta.dirname, ['lib/types/index.js'])(options)
  if (!original.some(item => item.name?.endsWith('/client'))) return original
  const preview = previewBundle(options).find(item => item.name?.endsWith('/client'))
  const banner = preview?.outputOptions?.banner
  if (!preview || !Array.isArray(preview.plugins) || typeof banner !== 'function' || !preview.define?.__DSH_PDFJS_ASSETS__) {
    throw new Error('Review the DSH document preview build adapter')
  }
  const bundle = clientBundle(import.meta.dirname, ['lib/types/index.js'], {
    clientBanner: fileName => {
      if (!['client.pdf.js', 'client.excel.js'].includes(fileName)) return
      const content = String(banner({ fileName, isEntry: false } as Parameters<typeof banner>[0]))
      const marker = content.lastIndexOf('window.__ModuleLoader__.load(')
      if (marker < 1) throw new Error('Missing preview license banner')
      return content.slice(0, marker)
    },
  })
  return bundle(options).map(config => config.name?.endsWith('/client') ? {
    ...config, plugins: [config.plugins, ...preview.plugins.slice(1), {
      name: 'athena-preview-compiled-imports',
      generateBundle(_options, outputs) {
        // DSH resolves relative requests only via require.async, never via synchronous require.
        for (const output of Object.values(outputs)) {
          if (output.type === 'chunk' && /\brequire\(["']\.\/client(?:\.[\w.-]+)?\.js["']\)/u.test(output.code)) {
            this.error('Athena preview chunks must load independently: ' + output.fileName + ' ' + output.code.match(/.{0,60}\brequire\(["']\.\/client.*?\.js["']\)/gu)?.join(' '))
          }
        }
      },
      resolveId(id: string) {
        // tsc emits Athena one directory deeper than src. Resolve the matching compiled upstream body.
        const prefix = '../../../../packages/client/ui-sidebar-documentpreview/src/client/'
        if (id.startsWith(prefix)) return resolve(import.meta.dirname,
          '../../packages/client/ui-sidebar-documentpreview/lib/types/client', id.slice(prefix.length))
        return null
      },
    }],
    inputOptions: { ...config.inputOptions, resolve: preview.inputOptions?.resolve },
    define: { ...config.define, __DSH_PDFJS_ASSETS__: preview.define.__DSH_PDFJS_ASSETS__ },
  } : config)
}
