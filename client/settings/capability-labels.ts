/** Human-readable names for common connected operations. */
import { skillGuides, toolGuides } from '../locales/capability-guides.ts'
import type { AthenaKey } from '../locales.ts'

const names: Readonly<Record<string, AthenaKey>> = {
  read: 'capabilities.read', glob: 'capabilities.glob', grep: 'capabilities.grep',
  write: 'capabilities.write', edit: 'capabilities.edit', apply_patch: 'capabilities.apply_patch', bash: 'capabilities.bash',
  read_image: 'capabilities.read_image', load_workspace_dependencies: 'capabilities.load_workspace_dependencies',
  athena_memory_suggest: 'capabilities.athena_memory_suggest',
  athena_memory_remember_explicit: 'capabilities.athena_memory_remember_explicit',
  athena_work_start: 'capabilities.athena_work_start', athena_work_plan: 'capabilities.athena_work_plan',
  athena_step_update: 'capabilities.athena_step_update', athena_work_report: 'capabilities.athena_work_report',
  athena_send_to_main: 'capabilities.athena_send_to_main',
  athena_artifact_register: 'capabilities.athena_artifact_register',
}

/** @param t - current dictionary. @param name - registered tool name. @returns operation display name. */
export function toolLabel(t: (key: AthenaKey) => string, name: string): string {
  const key = Object.hasOwn(names, name) ? names[name] : undefined
  return key === undefined ? name : t(key)
}

type Translate = (key: AthenaKey) => string

export function skillGuide(t: Translate, id: string) {
  return t('activity.locale') === 'zh-CN' && Object.hasOwn(skillGuides,id) ? skillGuides[id] : undefined
}

export function describeTool(t: Translate, name: string, original: string) {
  return t('activity.locale') === 'zh-CN' && Object.hasOwn(toolGuides,name) ? toolGuides[name] ?? original : original
}
