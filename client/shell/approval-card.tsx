/**
 * Business-worded approval card for the current conversation.
 *
 * Presentation only: the raw tool badge is not shown, and known sandbox
 * permission names are rendered as the operation scope a person can judge. The
 * request itself, its reason, the granted scope, and the allow/reject outcomes
 * are unchanged.
 */

import type { AthenaKey } from '../locales.ts'
import type { PendingApproval } from '../state/approval-queue.ts'
import css from './approval.module.css'

/** Tools whose decision changes a file. */
const FILE_TOOLS: ReadonlySet<string> = new Set(['write', 'edit', 'apply_patch', 'fs'])
/** Tools whose decision runs a command. */
const COMMAND_TOOLS: ReadonlySet<string> = new Set(['bash', 'pwsh', 'shell', 'terminal'])

/** Known Host permission names and their user-facing scope copy. */
const PERMISSION_SCOPES: ReadonlyArray<{ readonly token: string; readonly key: AthenaKey }> = [
  { token: 'danger-full-access', key: 'approval.scope.fullAccess' },
  { token: 'workspace-write', key: 'approval.scope.workspaceWrite' },
  { token: 'read-only', key: 'approval.scope.readOnly' },
]

/** Host parameter prefix that carries a permission name; not user vocabulary. */
const PERMISSION_PREFIX = /sandbox_permissions\s*=\s*/giu

/** @param toolName - Host tool requesting the decision. @returns business title key. */
function titleKeyOf(toolName: string): AthenaKey {
  if (FILE_TOOLS.has(toolName)) return 'approval.title.file'
  if (COMMAND_TOOLS.has(toolName)) return 'approval.title.command'
  return 'approval.title.action'
}

/**
 * Replace known permission names with the scope they mean.
 * @param reason - resolved request reason.
 * @param t - dictionary binding.
 * @returns display text with only the permission vocabulary mapped, plus the first scope.
 */
function mapPermissions(reason: string, t: (key: AthenaKey) => string): { text: string; scope: string | null } {
  let text = reason.replace(PERMISSION_PREFIX, '')
  let scope: string | null = null
  for (const permission of PERMISSION_SCOPES) {
    if (!text.includes(permission.token)) continue
    const label = t(permission.key)
    scope ??= label
    text = text.split(permission.token).join(label)
  }
  return { text, scope }
}

/** Approval card inputs. */
export interface ApprovalCardProps {
  readonly t: (key: AthenaKey) => string
  readonly pending: PendingApproval
}

/** One request awaiting the user; visible in every frame view. */
export function ApprovalCard({ t, pending }: ApprovalCardProps) {
  const mapped = mapPermissions(pending.reason ?? '', t)
  const reason = mapped.text.trim() === '' ? t('approval.reasonFallback') : mapped.text

  return (
    <section className={css.card} role="alertdialog" aria-live="assertive" aria-label={t(titleKeyOf(pending.toolName))}>
      <div className={css.head}>
        <span className={css.title}>{t(titleKeyOf(pending.toolName))}</span>
        <span className={css.scope}>{t('approval.tool')} · {pending.toolName}</span>
        <span className={css.scope}>{t('approval.scope')} · {mapped.scope ?? t('approval.once')}</span>
      </div>
      <p className={css.reason}>{reason}</p>
      <div className={css.actions}>
        <button type="button" className={css.reject} onClick={pending.reject}>{t('approval.reject')}</button>
        <button type="button" className={css.allow} onClick={pending.allowOnce}>{t('approval.allowOnce')}</button>
      </div>
    </section>
  )
}

/** Audit-only requests cannot grant permissions. Show the reason and a safe exit. */
export function ApprovalNotice({ t, issue, stop }: {
  t: ApprovalCardProps['t']; issue: { tool: string; reason: string; unavailable: boolean }; stop: () => void
}) {
  return <section role="alert" className={css.card}>
    <strong>{t(issue.unavailable ? 'approval.unavailable' : 'approval.waiting')}</strong>
    <p className={css.reason}>{issue.tool} · {mapPermissions(issue.reason, t).text}</p>
    <button type="button" className={css.reject} onClick={stop}>{t('approval.stop')}</button>
  </section>
}
