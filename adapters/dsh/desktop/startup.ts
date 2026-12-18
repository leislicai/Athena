import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { join, resolve, isAbsolute } from 'node:path'
import type { App } from 'electron'
import { preparePersonal } from './profile.ts'

/** Run before Desktop claims its single-instance lock, constructs paths or starts a host. */
export function configureAthena(app: App) {
  const env = process.env
  const checkout = resolve(app.getAppPath(), '../../../..')
  const legacy = join(checkout, 'runtime', 'athena-home')
  // Electron relaunch inherits the resolved profile environment but restores the
  // original --user-data-dir. Restore only this checkout's managed selection.
  const selection = join(checkout, '.tooling', 'personal-root.json')
  const resumed = !app.isPackaged && env.DSH_DESKTOP_DEV_APP === '1' &&
    !!env.DSH_HOME && env.ATHENA_PERSONAL_HOME === env.DSH_HOME &&
    env.DSH_DESKTOP_USER_DATA_DIR === resolve(env.DSH_HOME, '../desktop') &&
    env.ATHENA_DOCUMENTS_ROOT === resolve(env.DSH_HOME, '../../工作资料/Athena') &&
    existsSync(selection)
  const development = resumed || !app.isPackaged && (env.DSH_ATHENA_PERSONAL === '1' ||
    (env.DSH_HOME === legacy && env.DSH_DESKTOP_USER_DATA_DIR === join(checkout, 'runtime', 'athena-desktop-userdata')))
  const privateDir = join(app.getPath('appData'), 'Athena')
  // Demo, tests and custom hosts own their dataset. Never absorb an unrelated installed profile.
  if (!development && env.DSH_HOME?.trim()) return undefined
  if (!development && !existsSync(join(privateDir, 'Personal')) && existsSync(join(privateDir, 'dsh-home'))) {
    env.DSH_HOME = join(privateDir, 'dsh-home')
    return undefined
  }
  const mac = process.platform === 'darwin'
  const local = process.platform === 'win32' && env.LOCALAPPDATA ? join(env.LOCALAPPDATA, 'Athena') : privateDir
  const library = join(app.getPath('home'), 'Library')
  // Only a local development checkout can nominate a pre-existing external dataset.
  // Never silently rebuild a missing selection from stale migration data.
  let selected: string | undefined
  if (development && existsSync(selection)) {
    const {root, profileId} = JSON.parse(readFileSync(selection, 'utf8'))
    if (typeof root !== 'string' || !isAbsolute(root) || realpathSync(root) !== root ||
        (resumed && env.DSH_HOME !== join(root, 'Personal', 'dsh-home')) ||
        typeof profileId !== 'string' || !profileId ||
        JSON.parse(readFileSync(join(root, 'Personal', 'profile.json'), 'utf8')).profileId !== profileId) {
      throw new Error('指定的开发数据目录不可用，未切换到其他数据。')
    }
    selected = root
  }
  const paths = preparePersonal(selected ? {
    privateDir: selected, documents: join(selected, '工作资料'),
    cache: join(selected, 'Caches'), logs: join(selected, 'Logs'),
  } : {
    privateDir, documents: app.getPath('documents'),
    cache: mac ? join(library, 'Caches', 'Athena', 'Personal') : join(local, 'Cache', 'Personal'),
    logs: mac ? join(library, 'Logs', 'Athena', 'Personal') : join(local, 'Logs', 'Personal'),
  }, development ? checkout : undefined)
  delete env.DSH_ATHENA_PERSONAL
  env.DSH_HOME = paths.home
  env.DSH_DESKTOP_USER_DATA_DIR = paths.desktop
  env.ATHENA_PERSONAL_HOME = paths.home
  env.ATHENA_DOCUMENTS_ROOT = paths.work
  app.commandLine.removeSwitch('user-data-dir')
  app.commandLine.appendSwitch('user-data-dir', paths.desktop)
  app.commandLine.appendSwitch('disk-cache-dir', paths.cache)
  app.setPath('userData', paths.desktop)
  app.setPath('sessionData', paths.desktop)
  return paths.logs
}
