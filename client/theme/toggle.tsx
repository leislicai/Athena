/** Compact appearance control beside Athena's brand. */
import { useState } from 'react'
import { IconDarkOutlineRegular, IconLightOutlineRegular, Tooltip } from '@athena/platform/client-ui-primitives'
import type { AthenaKey } from '../locales.ts'
import { currentAppearance, saveAppearance } from './appearance.ts'
import css from './toggle.module.css'

/** @returns a switch that names the palette it will activate. */
export function AppearanceToggle({ t, sidebar = false }: { readonly t: (key: AthenaKey) => string; readonly sidebar?: boolean }) {
  const [appearance, setAppearance] = useState(currentAppearance)
  const next = appearance === 'dark' ? 'light' : 'dark'
  const label = t(next === 'light' ? 'appearance.switchLight' : 'appearance.switchDark')
  const Icon = next === 'light' ? IconLightOutlineRegular : IconDarkOutlineRegular
  return (
    <Tooltip portal label={label} side={sidebar ? 'right' : 'bottom'}>
      <button type="button" className={css.toggle} aria-label={label} onClick={() => {
        saveAppearance(next)
        setAppearance(next)
      }}>
        <Icon size={sidebar ? 24 : 16} />
        {!sidebar && <span>{t(next === 'light' ? 'appearance.light' : 'appearance.dark')}</span>}
      </button>
    </Tooltip>
  )
}
