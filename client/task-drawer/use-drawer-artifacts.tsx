import type { WorkState } from '../state/work.ts'
import { ArtifactLink } from '../library/artifact-card.tsx'
import { type TaskDrawerProps } from './drawer-types.tsx'
import type { useDrawerState } from './use-drawer-state.tsx'

type Inputs = Pick<TaskDrawerProps, 'state' | 't' | 'library'>
  & Pick<ReturnType<typeof useDrawerState>, 'detail'>

/** use drawer artifacts. */
export function useDrawerArtifacts({ detail, state, t, library }: Inputs) {
  const last = detail?.results.at(-1)
  const latest = last?.accepted === false ? undefined : last
  const previous = detail?.results.filter(row => row !== latest) ?? []
  // A new upload for the same task must not masquerade as the version under review.
  const refs = latest?.report.artifactVersions
  const outputs = state.artifacts.filter(file => {
    if (file.kind !== 'deliverable') return false
    if (!latest) return !previous.some(row => row.executionId === file.executionId)
    return file.executionId === latest.executionId && (!refs ||
      refs.some(ref => file.artifactId === ref.artifactId && file.versionId === ref.versionId))
  })
  const process = state.artifacts.filter(file => file.kind === 'process')
  const other = state.artifacts.filter(file => file.kind === 'deliverable' && !outputs.includes(file) &&
    !previous.some(row => row.executionId === file.executionId))
  const missing = refs?.some(ref => !state.artifacts.some(file =>
    file.executionId === latest?.executionId && file.artifactId === ref.artifactId && file.versionId === ref.versionId)) ?? false
  const renderFile = (artifact: WorkState['artifacts'][number]) => {
    if (!detail) return null
    return <ArtifactLink
      key={`${artifact.artifactId}:${artifact.versionId}`}
      artifact={artifact}
      openLabel={t('work.drawer.view')}
      otherFormatLabel={t('work.artifacts.otherFormat')}
      stateLabel={artifact.kind === 'process' ? t('work.artifacts.process')
        : t(artifact.executionId === latest?.executionId && latest.accepted === true ? 'work.fileAccepted'
          : artifact.executionId === latest?.executionId && latest.accepted === undefined && detail.status === 'awaiting_confirm'
            ? 'work.fileDraft' : 'work.artifacts.deliverable')}
      onOpenVersion={(fileId, versionId) => { void library.openFile(fileId, versionId) }}
    />
  }
  return { latest, outputs, renderFile, missing, previous, other, process }
}
