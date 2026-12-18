import { deckCheck, type Check } from '../../../../service/translation/assessment.ts'
import { slideManifest } from '../../../../service/library/slide-manifest.ts'
import type { LibraryStore } from '../../../../service/library/store.ts'
import type { WorkStore } from '../../../../service/work/store.ts'

export async function checkPresentation(store: WorkStore, library: LibraryStore, executionId: string,
  refs: readonly { artifactId: string; versionId: string }[], python: () => Promise<string>, signal: AbortSignal): Promise<Check | undefined> {
  const execution = store.execution(executionId)
  if (!execution) throw new Error('未找到当前执行记录。')
  const task = store.task(execution.task_id)!
  const instructions = [task.objective, ...store.requirements(task.task_id).filter(r => r.status === 'open').map(r => r.text)].join('\n')
  const frame = store.translation.intent(execution.session_id, task.task_id)
  const active = frame?.active
  const count = active?.pages?.quote ?? /(?:^|[^\d])([二两2三3四4五5]页)(?:的)?(?:PPT|演示文稿|汇报|幻灯片)/iu.exec(instructions)?.[1]
  const expected = count ? Number(count[0]) || '零一二三四五'.indexOf(count[0]!.replace('两','二')) : undefined
  const lockFirst = !!active?.lockFirst || /(?:第一页|首页)(?:保持)?(?:不变|不动|别改|不要改|锁定)/u.test(instructions)
  const baseline = store.executionBaseline(executionId)
  const secondScope = active?.secondScope?.quote ?? /第二页只写已部署|待上线也可以单列|待上线单列/u.exec(instructions)?.[0]
  if (!expected && !lockFirst && !secondScope) return
  if (active?.input && (!baseline || baseline.files.length !== 1)) return {ok:false,summary:'缺少唯一可核对的冻结输入版本，无法证明使用了指定版本。'}
  if (baseline && (baseline.fileSelectionRevision !== library.selection(task.task_id).revision
    || (active?.input && !baseline.files.some(file => 'v' + String(file.versionNumber) === active.input!.quote.toLowerCase())))) {
    return {ok:false,summary:'输入版本已变化。旧版产物已保留，尚未按新输入核对。'}
  }
  const decks = refs.map(ref => {
    const row = store.artifactRecord(ref.artifactId)
    if (!row || row.version_id !== ref.versionId || row.execution_id !== executionId || row.kind !== 'deliverable') return
    return row
  }).filter(row => row && /\.pptx$/iu.test(row.name))
  if (decks.length !== 1) return {ok:false, summary:'尚未找到本次执行唯一可核对的 PPTX 交付版本。'}
  const deck = decks[0]!
  const original = baseline?.files.filter(file => /\.pptx$/iu.test(file.name)) ?? []
  try {
    const exe = await python()
    const read = async (fileId: string, versionId: string) => {
      const source = library.previewSource(fileId, versionId)
      const { bytes } = await source.read(signal, 50 * 1024 * 1024)
      return slideManifest(bytes, exe, signal)
    }
    const actual = await read(deck.file_id, deck.version_id)
    const first = lockFirst && original.length === 1 ? await read(original[0]!.fileId, original[0]!.versionId) : undefined
    if (signal.aborted) signal.throwIfAborted()
    if (store.artifactRecord(deck.artifact_id)?.version_id !== deck.version_id
      || store.task(task.task_id)?.detail_revision !== task.detail_revision
      || store.translation.intent(execution.session_id, task.task_id)?.revision !== frame?.revision
      || (baseline && baseline.fileSelectionRevision !== library.selection(task.task_id).revision)) {
      return {ok:false,summary:'核对期间要求或文件已变化，请使用最新版本。'}
    }
    return deckCheck(actual, { pages: expected ?? actual.pages, lockFirst,
      onlyDeployed: secondScope === '第二页只写已部署', separatePending: !!secondScope?.startsWith('待上线'),
      ...(first ? { original: first } : {}) })
  } catch {
    signal.throwIfAborted()
    return {ok:false,summary:'无法读取并验证演示文稿，当前只能保留草稿。'}
  }
}
