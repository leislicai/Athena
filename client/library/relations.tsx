import { useEffect } from 'react'
import { ArtifactCard } from './artifact-card.tsx'
import type { LibraryPageProps } from './types.ts'
import type { Translate } from './records.tsx'
import css from './library.module.css'
import ui from '../theme/page.module.css'

export function Relations({p,t,query}:{p:LibraryPageProps;t:Translate;query:string}){
  const {labels:l,selectedRelationId:id,mode,relatedArtifacts,linkedFiles}=p
  const needle = query.trim().toLowerCase()
  const choices = p.relations.filter(row => row.title.toLowerCase().includes(needle))
  const active = choices.find(row => row.id === id)
  // The shell rebuilds the choices on every store notification. Only a new target should trigger selection.
  const fallbackId = active ? undefined : choices[0]?.id
  const { onSelectRelation } = p
  useEffect(() => {
    if (fallbackId !== undefined) onSelectRelation(fallbackId)
  }, [mode, fallbackId, onSelectRelation])
  const seen=new Set<string>()
  function first(file:string,version:string){
    const key=JSON.stringify([file,version])
    if(seen.has(key))return false
    seen.add(key)
    return true
  }
  const visible = mode === 'work' ? relatedArtifacts.filter(item => item.taskId === id) : relatedArtifacts
  const delivered=visible.filter(a=>a.kind==='deliverable'&&first(a.fileId,a.versionId))
  const inputs=linkedFiles.filter(a=>first(a.fileId,a.versionId))
  const process=visible.filter(a=>a.kind==='process'&&(mode==='work'||first(a.fileId,a.versionId)))
  const cards=(rows:typeof relatedArtifacts)=>rows.map(a=><ArtifactCard compact key={a.artifactId+':'+a.versionId}
    artifact={a} versions={p.artifactVersionsById[a.artifactId]??[]} processLabel={l.processArtifact}
    deliverableLabel={l.deliverable} versionLabel={l.version} openLabel={l.artifactOpen}
    versionsLabel={l.versionHistory} relatedWorkLabel={l.relatedWork} sourceLabel={l.artifactSource}
    formatLabel={l.artifactFormat} otherFormatLabel={l.otherFormatLabel} createdLabel={l.artifactCreated}
    inputsLabel={l.artifactInputs} newWorkLabel={l.newWork} onOpenVersion={p.onOpenLinkedFile}
    onLoadVersions={()=>p.onLoadArtifactVersions(a.artifactId)} onOpenWork={p.onOpenRelatedWork}
    onStartNewWork={p.onStartNewWorkFromArtifact} onOpenInputs={p.onOpenArtifactInputs}/>)
  return <div className={css.relations}>
    <nav>{choices.map(r=><button key={r.id} aria-current={r.id===id?'true':undefined}
      onClick={()=>p.onSelectRelation(r.id)}>{r.title}</button>)}
      {p.onMoreRelations&&<button onClick={p.onMoreRelations}>{l.loadMore}</button>}
      {!choices.length&&<p className={ui.empty}>{l.emptyRelations}</p>}</nav>
    {active&&<section key={active.id}>
      <div className={css.heading}><h2>{active.title}</h2><button onClick={()=>mode==='goal'?p.onShowGoal?.(active.id):p.onOpenRelatedWork(active.id)}>{l.artifactOpen} ›</button></div>
      {delivered.length>0&&<><h3>{mode==='goal'?t('library.fromWork'):l.deliverable}</h3>{cards(delivered)}</>}
      {inputs.length>0&&<><h3>{mode==='goal'?t('library.direct'):l.original}</h3>
        {inputs.map(f=><button className={css.input} key={f.linkId} onClick={()=>p.onOpenLinkedFile(f.fileId,f.versionId,f.sourceExtractionId)}>{f.fileName}</button>)}</>}
      {process.length>0&&<details><summary><h3>{l.processArtifact}</h3>　{process.length}</summary>{cards(process)}</details>}
      {p.relatedArtifactsLoading?<p>{l.loading}</p>:!seen.size&&!process.length&&<p className={ui.empty}>{l.emptyFiles}</p>}
      {p.hasMore&&<button onClick={p.onLoadMore}>{l.loadMore}</button>}
    </section>}
  </div>
}
