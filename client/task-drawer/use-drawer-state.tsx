import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { AthenaPlanValue as PlanValue, AthenaTaskDetail as TaskDetail } from '@athena/contracts'
import { type TaskDrawerProps } from './drawer-types.tsx'

type Inputs = Pick<TaskDrawerProps, 'library' | 'state' | 'onReadPlan' | 't'>

/** use drawer state. */
export function useDrawerState({ library, state, onReadPlan, t }: Inputs) {
  const libraryState = useSyncExternalStore(library.subscribe, library.getSnapshot, library.getSnapshot)
  const executionManifest = libraryState.executionManifest
  const executionInputs = executionManifest?.executionId === state.detail?.execution?.executionId
    ? libraryState.executionInputs : []
  const readPlanRef = useRef(onReadPlan)
  readPlanRef.current = onReadPlan
  const detail: TaskDetail | null = state.detail
  const [editing, setEditing] = useState<PlanValue | null>(null)
  const [inspected, setInspected] = useState<PlanValue | null>(null)
  const [changeOpen, setChangeOpen] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [ending, setEnding] = useState(false)
  const [requirement, setRequirement] = useState('')
  const [currentPlan, setCurrentPlan] = useState<PlanValue | null>(null)
  const [wide, setWide] = useState(false)
  const closeButton = useRef<HTMLButtonElement>(null)
  const processGroup = useRef<HTMLDetailsElement>(null)
  const sizeLabel = t(wide ? 'work.drawer.narrow' : 'work.drawer.widen')
  useEffect(() => {
    setNote('')
    setRequirement('')
    setChangeOpen(null)
    setEnding(false)
    setInspected(null)
  }, [state.drawerTaskId])
  return {
    closeButton, ending, setEnding, setNote, setChangeOpen, libraryState, setCurrentPlan, readPlanRef,
    detail, processGroup, changeOpen, note, requirement, setRequirement, currentPlan, setEditing,
    setInspected, inspected, executionInputs, wide, sizeLabel, setWide, editing
  }
}
