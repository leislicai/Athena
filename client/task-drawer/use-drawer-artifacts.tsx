import type { WorkState } from '../state/work.ts'
import { ArtifactCard } from '../library/artifact-card.tsx'
import { type TaskDrawerProps } from './drawer-types.tsx'
import type { useDrawerState } from './use-drawer-state.tsx'

type Inputs = Pick<TaskDrawerProps, 'state' | 't' | 'library' | 'work' | 'onStartNewWorkFromArtifact' | 'onOpenTask'>
  & Pick<ReturnType<typeof useDrawerState>, 'detail' | 'processGroup'>

/** use drawer artifacts. */
export function useDrawerArtifacts({ detail, state, t, library, work, processGroup, onStartNewWorkFromArtifact, onOpenTask }: Inputs) {
  const last = detail?.results.at(-1)
  const latest = last?.accepted === false ? undefined : last
  const previous = detail?.results.filter(row => row !== latest) ?? []
  const outputs = state.artifacts.filter(file => file.kind === 'deliverable' &&
    !previous.some(row => row.executionId === file.executionId))
  const process = state.artifacts.filter(file => file.kind === 'process')
  const missing = latest?.report.artifactVersions?.some(ref => !state.artifacts.some(file =>
    file.artifactId === ref.artifactId && file.versionId === ref.versionId)) ?? false
  const renderFile = (artifact: WorkState['artifacts'][number]) => {
    if (!detail) return null
    const sourcePlan = detail.plans.find(plan => plan.version === artifact.planVersion) ?? detail.plan
    const sourceStep = artifact.stepId === undefined
      ? undefined
      : sourcePlan?.steps.find(step => step.stepId === artifact.stepId)
    const sourceValue = sourceStep?.title ?? (artifact.messageSeq === undefined ? undefined : t('work.artifacts.analysis'))
    return <ArtifactCard
      key={`${artifact.artifactId}:${artifact.versionId}`}
      artifact={artifact}
      compact
      versions={state.artifactVersionsById[artifact.artifactId] ?? []}
      processLabel={t('work.artifacts.process')}
      deliverableLabel={t('work.artifacts.deliverable')}
      versionLabel={t('library.version')}
      openLabel={t('work.drawer.view')}
      versionsLabel={t('work.artifacts.versions')}
      relatedWorkLabel={t('work.artifacts.viewProcess')}
      sourceLabel={t('work.artifacts.source')}
      formatLabel={t('work.artifacts.format')}
      otherFormatLabel={t('work.artifacts.otherFormat')}
      createdLabel={t('work.artifacts.created')}
      {...sourceValue === undefined ? {} : { sourceValue }}
      inputsLabel={t('work.artifacts.inputs')}
      stateLabel={artifact.kind === 'process' ? t('work.artifacts.process')
        : t(artifact.executionId === latest?.executionId && latest.accepted === true ? 'work.fileAccepted'
          : artifact.executionId === latest?.executionId && latest.accepted === undefined && detail.status === 'awaiting_confirm'
            ? 'work.fileDraft' : 'work.artifacts.deliverable')}
      newWorkLabel={t('work.artifacts.newWork')}
      onOpenVersion={(fileId, versionId) => { void library.openFile(fileId, versionId) }}
      onLoadVersions={() => { void work.loadArtifactVersions(artifact.artifactId) }}
      onOpenWork={() => {
        const group = processGroup.current
        if (!group) return
        group.open = true
        group.scrollIntoView({ block: 'nearest' })
        group.querySelector('summary')?.focus({ preventScroll: true })
      }}
      onStartNewWork={onStartNewWorkFromArtifact}
      onOpenInputs={(taskId, _executionId, snapshotId) => {
        onOpenTask(taskId)
        work.selectContextSnapshot(snapshotId)
      }}
    />
  }
  return { latest, outputs, renderFile, missing, previous, process }
}
