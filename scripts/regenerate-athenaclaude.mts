/**
 * Regenerate AthenaClaude: the Athena development app bound to the AthenaClaude data set.
 * Generates into apps/desktop/.desktop-build/athenaclaude, apart from the demo launcher's development directory.
 * The generated bundle is the program the app runs, so it carries AthenaClaude's own identity (identifier
 * com.athena.dev.athenaclaude, name AthenaClaude): the identifier prepareDevelopmentApp derives from the app root
 * is the demo launcher's, and Launch Services would treat both apps as one. Every run applies the identity, signs
 * and registers the bundle again, then replaces ~/Applications/AthenaClaude.app with a copy.
 * Before the data set's first start it writes the profile patch that sets the initial working directory;
 * an existing patch is never overwritten. Quit AthenaClaude before running.
 * Run from the repository root: node --import tsx/esm <athena>/scripts/regenerate-athenaclaude.mts
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

process.env.DSH_DESKTOP_PRODUCT = 'athena'
const ATHENA = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DESKTOP = join(ATHENA, 'vendor', 'deepseek-harness', 'apps', 'desktop')
const DATA = join(homedir(), 'Library', 'Application Support', 'AthenaClaude')
const DSH_HOME = join(DATA, 'dsh-home')
const WORKING_DIRECTORY = join(homedir(), 'Documents', 'AthenaClaude')
const TARGET = join(homedir(), 'Applications', 'AthenaClaude.app')
const LSREGISTER = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister'
const IDENTITY = { CFBundleIdentifier: 'com.athena.dev.athenaclaude', CFBundleName: 'AthenaClaude', CFBundleDisplayName: 'AthenaClaude' }

async function load<T>(path: string): Promise<T> { return await import(pathToFileURL(path).href) as T }

/** Create a file that must not exist yet; false when it already exists, so an existing file is never overwritten. */
function writeNew(path: string, text: string): boolean {
  try {
    writeFileSync(path, text, { flag: 'wx' })
    return true
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST') return false
    throw error
  }
}

// The legacy data set is separate. Never recreate its search entry over the current Athena installation.
if (existsSync(join(homedir(), 'Applications', 'Athena.app')) ||
    (existsSync(TARGET) && !readFileIdentity(TARGET))) {
  throw new Error('Athena development is managed by scripts/更新Athena开发版.command. The legacy data set was left intact.')
}

function readFileIdentity(bundle: string): boolean {
  return execFileSync('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', join(bundle,'Contents','Info.plist')],
    {encoding:'utf8'}).trim() === IDENTITY.CFBundleIdentifier
}

const electron = createRequire(join(DESKTOP, 'package.json'))('electron') as string
const { prepareDevelopmentApp } = await load<{ prepareDevelopmentApp: (options: Record<string, unknown>) => string }>(
  join(DESKTOP, 'scripts', 'development-app.ts'))
const { developmentRuntimeDirectory } = await load<{ developmentRuntimeDirectory: () => string }>(
  join(DESKTOP, 'scripts', 'desktop-build-paths.mjs'))
const { currentProduct } = await load<{ currentProduct: () => unknown }>(join(DESKTOP, 'src', 'product.ts'))

const patch = join(DSH_HOME, 'profiles', 'desktop', 'cordis.patch.yml')
mkdirSync(dirname(patch), { recursive: true, mode: 0o700 })
const written = writeNew(patch, [
  '# Your patch layer for this dsh profile, applied after every bundle layer:',
  '# a top-level YAML array of loader patch entries (id-targeted config',
  '# overrides, disables, and insert lists; `!!js` expressions allowed).',
  '- id: athena-app-api',
  '  config:',
  `    workingDirectory: ${JSON.stringify(WORKING_DIRECTORY)}`,
  '',
].join('\n'))
console.log(written ? `wrote profile patch: ${patch}` : `kept existing profile patch: ${patch}`)

const executable = prepareDevelopmentApp({
  electron, appRoot: DESKTOP, directory: join(DESKTOP, '.desktop-build', 'athenaclaude'), home: DSH_HOME, userData: DATA,
  mainPort: 9329, rendererPort: 9322, hostPort: 9330, openDevtools: '0',
  primaryRuntime: developmentRuntimeDirectory(), product: currentProduct(),
})
const bundle = dirname(dirname(dirname(executable)))
// prepareDevelopmentApp does not rebuild a bundle whose stamp matches, so the identity is applied on every run.
for (const [key, value] of Object.entries(IDENTITY)) {
  execFileSync('/usr/bin/plutil', ['-replace', key, '-string', value, join(bundle, 'Contents', 'Info.plist')])
}
execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', bundle], { stdio: 'pipe' })
execFileSync(LSREGISTER, ['-f', bundle])
const staging = `${TARGET}.new`
rmSync(staging, { recursive: true, force: true })
execFileSync('/usr/bin/ditto', [bundle, staging])
rmSync(TARGET, { recursive: true, force: true })
renameSync(staging, TARGET)
execFileSync(LSREGISTER, ['-f', TARGET])
console.log(`AthenaClaude: ${TARGET}`)
console.log(`data set: ${DATA}`)
