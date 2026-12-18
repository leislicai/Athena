import { assistantName, isAthena } from '../state/assistants/presentation.ts'
import type { ContextPanelProps } from './context-panel.tsx'
import css from './drawer.module.css'

type Props = Pick<ContextPanelProps, 't'|'assistants'|'assistantSelection'|'busy'|'assistantBusy'|'onSetAssistantSelection'>

/** Persistent work preference, independent of any @ choice on a single message. */
export function AssistantSetting({t,assistants,assistantSelection:selection,busy,assistantBusy,onSetAssistantSelection}:Props) {
  const selected=assistants.find(item=>item.assistantId===selection?.assistantId)
  const disabled=busy||assistantBusy||selection===null
  const label=selection===null?t('work.details.loading'):selection.assistantId===undefined?t('assistant.useDefault'):
    !selected||selected.state!=='active'?t('assistant.state.disabled'):
    assistantName(selected,t)+(selected.headVersionId===selection.versionId?'':' · '+t('assistant.savedVersion'))
  return <details className={css.workAssistant} onKeyDown={event=>{
    if(event.key==='Escape'&&event.currentTarget.open){
      event.stopPropagation()
      event.preventDefault()
      event.currentTarget.open=false
      event.currentTarget.querySelector('summary')?.focus()
    }
  }}>
    <summary>{t('work.details.chooseAssistant')}<span>{label}</span>
      <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5"/></svg>
    </summary>
    <div role="group" aria-label={t('work.details.chooseAssistant')}>
      {[null,...assistants.filter(item=>!isAthena(item)&&item.state==='active')].map(item=>{
        const active=item===null?selection?.assistantId===undefined:
          selection?.assistantId===item.assistantId && selection.versionId===item.headVersionId
        return <button key={item?.assistantId??'auto'} type="button" aria-pressed={active} disabled={disabled}
          onClick={event=>{
            const menu=event.currentTarget.closest('details')
            if(menu){menu.open=false;menu.querySelector('summary')?.focus()}
            if(!active)onSetAssistantSelection(item?{assistantId:item.assistantId,versionId:item.headVersionId}:null)
          }}>
          <span>{item?.name??t('assistant.useDefault')}
            {item&&<small>{t(`assistant.category.${item.category}`)} · v{item.headVersion}</small>}
          </span>
          {active&&<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
            <path d="m3 8 3 3 7-7" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/>
          </svg>}
        </button>
      })}
    </div>
  </details>
}
