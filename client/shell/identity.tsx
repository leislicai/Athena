import { createContext, useContext, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { IconChevronLeftOutlineRegular, useModalLayer } from '@athena/platform/client-ui-primitives'
import type { AthenaIdentity } from '@athena/contracts'
import type { AthenaKey } from '../locales.ts'
import { type IdentityStore, DEFAULT_IDENTITY } from '../state/identity.ts'
import type { MemoryStore } from '../state/memory.ts'
import { MemoryPage } from '../memory/page.tsx'
import { BrandMark } from './brand.tsx'
import { IconMemory } from './nav-icons.tsx'
import css from './identity-editor.module.css'

type Translate = (key: AthenaKey) => string
interface Profile {
  value: AthenaIdentity
  loaded: boolean
  error: boolean
  store: IdentityStore
  memory: MemoryStore
  onOpenTask: (taskId: string) => void
}
const IdentityContext = createContext<Profile | null>(null)

export function IdentityProvider({ store, memory, onOpenTask, children }: Pick<Profile, 'store' | 'memory' | 'onOpenTask'> & { children: ReactNode }) {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot)
  return <IdentityContext.Provider value={{ ...state, store, memory, onOpenTask }}>{children}</IdentityContext.Provider>
}

export function useIdentity() {
  return useContext(IdentityContext)?.value ?? DEFAULT_IDENTITY
}

export function IdentityAvatar({ avatar }: Pick<AthenaIdentity, 'avatar'>) {
  return avatar ? <img className={css.image} src={avatar} alt="" /> : <BrandMark />
}

/** The panel is layered over the work list, so its route, scroll and drafts stay mounted. */
export function EditableAvatar({ t }: { t: Translate }) {
  const profile = useContext(IdentityContext)
  const [host, setHost] = useState<HTMLElement | null>(null)
  if (!profile) return <BrandMark />
  return <div className={css.avatar}>
    <IdentityAvatar avatar={profile.value.avatar} />
    <button type="button" className={css.pencil} aria-label={t('identity.edit')} aria-haspopup="dialog"
      onClick={event => {
        if (profile.error) void profile.store.load()
        setHost(event.currentTarget.closest<HTMLElement>('aside, main'))
      }}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M4 16 16 4a2.8 2.8 0 0 1 4 4L8 20l-5 1zM14 6l4 4" />
      </svg>
    </button>
    {host && createPortal(<IdentitySheet t={t} profile={profile} close={() => setHost(null)} />, host)}
  </div>
}

/** Crop and re-encode locally. Do not persist the source image, its path or its metadata. */
export async function avatarFromFile(file: File): Promise<string> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || !file.size || file.size > 10 * 1024 * 1024) throw new Error('image')
  const image = await createImageBitmap(file)
  try {
    const side = Math.min(image.width, image.height)
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 256
    const ctx = canvas.getContext('2d')
    if (!ctx || side === 0) throw new Error('image')
    ctx.fillStyle = '#edeaf6'
    ctx.fillRect(0, 0, 256, 256)
    ctx.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 256, 256)
    const data = canvas.toDataURL('image/jpeg', 0.88)
    if (!data.startsWith('data:image/jpeg;base64,') || data.length > 140000) throw new Error('image')
    return data
  } finally { image.close() }
}

function IdentitySheet({ t, profile, close }: { t: Translate; profile: Profile; close: () => void }) {
  const { store, memory, value, loaded, error } = profile
  const dialog = useRef<HTMLElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState<AthenaIdentity | null>(null)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<AthenaKey | null>(null)
  const [memories, setMemories] = useState(false)
  const [discard, setDiscard] = useState(false)
  const memoryLink = useRef<HTMLButtonElement>(null)
  const resume = useRef<HTMLButtonElement>(null)
  const name = useRef<HTMLInputElement>(null)
  const previous = useRef({ memories, discard })
  const current = draft ?? value
  const dirty = current.name.trim() !== value.name || current.avatar !== value.avatar || current.style.trim() !== value.style
  const change = (patch: Partial<AthenaIdentity>) => {
    setFailure(null)
    setDraft(previous => ({ ...(previous ?? value), ...patch }))
  }
  const back = () => {
    if (busy) return
    if (memories) setMemories(false)
    else if (discard) setDiscard(false)
    else if (dirty) setDiscard(true)
    else close()
  }
  useModalLayer(dialog, true, back)
  useLayoutEffect(() => {
    if (discard) resume.current?.focus()
    else if (previous.current.memories && !memories) memoryLink.current?.focus()
    else if (previous.current.discard) name.current?.focus()
    previous.current = { memories, discard }
  }, [discard, memories])
  const upload = async (file: File) => {
    setBusy(true)
    try { change({ avatar: await avatarFromFile(file) }) }
    catch { setFailure('identity.imageError') }
    finally { setBusy(false) }
  }
  const save = async () => {
    if (busy || !dirty || !current.name.trim()) return
    setBusy(true)
    const ok = await store.save({ ...current, name: current.name.trim(), style: current.style.trim() })
    if (ok) close()
    else { setFailure('identity.failed'); setBusy(false) }
  }
  const title = t(memories ? 'identity.memories' : 'identity.edit')
  return <section ref={dialog} className={css.sheet} role="dialog" aria-modal="true" aria-label={title}>
    {!memories && <div className={css.toolbar}>
      <button type="button" data-modal-autofocus aria-label={t('identity.back')} disabled={busy} onClick={back}><IconChevronLeftOutlineRegular size={18}/></button>
      <strong>{title}</strong>
      {loaded && !discard && <button className={css.save} type="button" disabled={busy || !dirty || !current.name.trim()} onClick={() => void save()}>
        {t(busy ? 'identity.saving' : 'identity.save')}</button>}
    </div>}
    {memories ? <div className={css.memory}>
      <MemoryPage t={t} onBack={back} store={memory} onOpenTask={id => { close(); profile.onOpenTask(id) }}/>
    </div> : !loaded ? <div className={css.notice}>
      <p>{t(error ? 'identity.unavailable' : 'identity.loading')}</p>
      {error && <button type="button" onClick={() => void store.load()}>{t('identity.retry')}</button>}
    </div> : discard ? <div className={css.notice}>
      <p role="alert">{t('identity.discardHint')}</p>
      <button type="button" ref={resume} onClick={() => setDiscard(false)}>{t('identity.resume')}</button>
      <button type="button" className={css.danger} onClick={close}>{t('identity.discard')}</button>
    </div> : <div className={css.body}>
      <div className={css.photo}>
        <IdentityAvatar avatar={current.avatar}/>
        <input hidden ref={picker} type="file" accept="image/jpeg,image/png,image/webp" onChange={event => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void upload(file)
        }} />
        <div>
          <button type="button" disabled={busy} onClick={() => picker.current?.click()}>{t('identity.photo')}</button>
          {current.avatar && <button type="button" disabled={busy} onClick={() => change({ avatar: '' })}>{t('identity.reset')}</button>}
        </div>
      </div>
      {failure && <p role="alert" className={css.danger}>{t(failure)}</p>}
      <label>{t('identity.name')}<input type="text" ref={name} value={current.name} disabled={busy} required maxLength={32}
        onChange={event => change({ name: event.target.value })} /></label>
      <div className={css.style}>
        <label>{t('identity.style')}<textarea rows={4} placeholder={t('identity.example')} value={current.style}
          disabled={busy} maxLength={600} onChange={event => change({ style: event.target.value })} /></label>
        <div className={css.choices}>{(['brief', 'warm', 'precise'] as const).map(key => {
          const suggestion = t(`identity.${key}Text`)
          return <button key={key} type="button" disabled={busy} aria-pressed={current.style === suggestion}
            onClick={() => change({ style: current.style === suggestion ? '' : suggestion })}>{t(`identity.${key}`)}</button>
        })}</div>
        <small>{t('identity.hint')}</small>
      </div>
      <button ref={memoryLink} className={css.link} type="button" disabled={busy} onClick={() => { setMemories(true); void memory.load() }}>
        <IconMemory size={20}/><span>{t('identity.memories')}<small>{t('identity.memoryHint')}</small></span>
        <IconChevronLeftOutlineRegular size={16}/>
      </button>
    </div>}
  </section>
}
