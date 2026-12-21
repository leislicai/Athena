import { useState } from 'react'
import { IconDeliverDocRegular } from '@athena/platform/client-ui-primitives'
import type { AthenaWorkFile } from '@athena/contracts'
import { labelMatches } from '../work-list/filters.ts'
import type { TaskCardProps } from './task-card.tsx'
import css from './today.module.css'

type Props = Pick<TaskCardProps, 't' | 'search'> & {
  files: readonly AthenaWorkFile[]
  open: NonNullable<TaskCardProps['onOpenFile']>
  approved: boolean
}

/** A matching attachment should be visible even when the rest of the delivery is folded. */
export function DeliveryFiles({ files, search, t, open, approved }: Props) {
  const [expanded, setExpanded] = useState(false)
  const [opening, setOpening] = useState<string>()
  const [failed, setFailed] = useState(false)
  const needle = search.trim().normalize('NFC').toLowerCase()
  const match = needle ? files.filter(file => labelMatches(file.name, needle)) : []
  const preview = match.length ? match.slice(0, 2) : files.slice(0, 2)
  const hiddenCount = files.length - preview.length
  async function inspect(file: AthenaWorkFile) {
    if (opening) return
    setOpening(file.versionId)
    setFailed(false)
    try {
      if (await open(file.fileId, file.versionId) === false) setFailed(true)
    } catch {
      setFailed(true)
    } finally { setOpening(undefined) }
  }
  return <div className={css.files}>
    {(expanded ? files : preview).map(file => {
      const label = file.name + ' · v' + file.versionNumber
      return <button type="button" key={file.fileId + '/' + file.versionId} className={css.file}
        title={label} aria-label={label + ' · ' + t(approved ? 'work.fileAccepted' : 'work.fileDraft')}
        aria-busy={opening === file.versionId} aria-disabled={!!opening} onClick={() => { void inspect(file) }}>
        <IconDeliverDocRegular size={16} /><span>{file.name}</span><small>v{file.versionNumber}</small>
      </button>
    })}
    {hiddenCount > 0 && <button type="button" className={css.moreFiles} aria-expanded={expanded}
      onClick={() => setExpanded(!expanded)}>
      {expanded ? t('work.list.lessFiles') : t('work.list.moreFiles').replace('{count}', String(hiddenCount))}
    </button>}
    {failed && <span role="alert">{t('work.list.fileError')}</span>}
  </div>
}
