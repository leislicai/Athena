import type { AthenaTaskDetail } from '@athena/contracts'
import type { AthenaKey } from '../locales.ts'
import css from './current-instructions.module.css'

type Props = {
  items: AthenaTaskDetail['currentInstructions']
  t: (key: AthenaKey) => string
  onLocate: (seq: number) => void
}

const labels: Record<string,AthenaKey> = {
  condition:'work.intent.condition', proposed:'work.intent.proposed', target:'work.intent.target', goal:'work.intent.goal', reference:'work.intent.reference',
  noCode:'work.intent.noCode', noSend:'work.intent.noSend', exclude:'work.intent.exclude',
  lockFirst:'work.intent.lockFirst', secondScope:'work.intent.secondScope', input:'work.intent.input',
  acceptance:'work.intent.acceptance', pages:'work.intent.pages',
}

export function CurrentInstructions({ items, t, onLocate }: Props) {
  if (!items?.length) return null
  return <section className={css.group}>
    <h3>{t('work.intent.heading')}</h3>
    <dl>{items.map(({key,quote,previous,userSeq}, index) => {
      const label = labels[key]
      if (!label || !Object.hasOwn(labels,key)) return null
      return <div key={key + '/' + index} className={css.row}>
        <dt>{t(label)}</dt>
        <dd>{quote}
          {previous && <details><summary>{t('work.intent.previous')}</summary><s>{previous}</s></details>}
        </dd>
        {userSeq !== undefined && <button type="button" onClick={()=>onLocate(userSeq)}>{t('work.intent.source')}</button>}
      </div>
    })}</dl>
  </section>
}
