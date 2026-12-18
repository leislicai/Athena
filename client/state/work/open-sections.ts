import type { WorkGroups } from './contracts.ts'

/** Both Today and the shortcut use the server's partition of open work. */
export function openWorkSections(groups: WorkGroups) {
  return {
    pending: [...groups.needsYou, ...groups.needsMaterials, ...groups.needsResume],
    active: groups.active,
  }
}
