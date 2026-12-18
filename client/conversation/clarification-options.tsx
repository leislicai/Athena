import css from './clarification.module.css'

interface Props {
  options: readonly string[]
  draft: string
  busy: boolean
  setDraft: (value: string) => void
}

/** A shortcut fills an editable draft. Only the normal send action can submit it. */
export function ClarificationOptions({ options, draft, busy, setDraft }: Props) {
  if (busy || draft !== '' || !options.length) return null
  return (
    <div className={css.clarification}>
      {options.map(option =>
        <button type="button" key={option} onClick={() => setDraft(option)}>{option}</button>)}
    </div>
  )
}
