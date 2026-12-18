import { checkReadback } from '../../../../service/translation/readback.ts'
import { deckCheck, type Check } from '../../../../service/translation/assessment.ts'
import { slideManifest } from '../../../../service/library/slide-manifest.ts'
import type { LibraryStore } from '../../../../service/library/store.ts'
import type { WorkStore } from '../../../../service/work/store.ts'

export async function checkDelivery(store: WorkStore, library: LibraryStore, executionId: string,
  refs: readonly { artifactId: string; versionId: string }[], python: () => Promise<string>, signal: AbortSignal): Promise<Check | undefined> {
  const execution = store.execution(executionId)
  if (!execution) throw new Error('未找到当前执行记录。')
  const task = store.task(execution.task_id)!
  const owner = store.instructionSession(execution.session_id, task.task_id)
  const frame = store.translation.intent(owner, task.task_id)
  const active = frame?.active
  const baseline = store.executionBaseline(executionId)
  const items = frame?.conditions ?? []
  // Compatibility with existing, explicitly recorded constraints only. Never infer them from a filename or message.
  const count=active?.pages?.quote.trim().replace(/页$/u,'')
  const parsed=count ? Number(count) || '零一二三四五六七八九十'.indexOf(count) : 0
  const expected=parsed>0 && Number.isSafeInteger(parsed) ? parsed : undefined
  const lockFirst=!!active?.lockFirst
  const checkSlides=!!expected || lockFirst
  const checkText=items.some(item=>item.test!=='review')
  if (!refs.length && !checkSlides && !checkText) return
  if (active?.input && (!baseline || baseline.files.length !== 1)) return {ok:false,summary:'缺少唯一可核对的冻结输入版本，无法证明使用了指定版本。'}
  if (baseline && (baseline.fileSelectionRevision !== library.selection(task.task_id).revision
    || (active?.input && !baseline.files.some(file => 'v' + String(file.versionNumber) === active.input!.quote.toLowerCase())))) {
    return {ok:false,summary:'输入版本已变化。旧版产物已保留，尚未按新输入核对。'}
  }
  const versions = []
  for (const ref of refs) {
    const row = store.artifactRecord(ref.artifactId)
    if (!row || row.version_id !== ref.versionId || row.execution_id !== executionId || row.kind !== 'deliverable')
      return {ok:false,hold:true,summary:'交付文件版本已变化，已保留草稿。'}
    versions.push(row)
  }
  const single = versions.length === 1 ? versions[0] : undefined
  // Read only the immutable outputs selected for this report. A text reply has no file to check.
  // The detailed readback below also verifies the digest for its target.
  if (!checkText) {
    for (const file of versions) {
      signal.throwIfAborted()
      const deck = file.name.toLowerCase().endsWith('.pptx')
      if (checkSlides && deck) continue
      try {
        if (deck) {
          const {bytes} = await library.previewSource(file.file_id,file.version_id).read(signal,50 * 1024 * 1024)
          await slideManifest(bytes,await python(),signal)
        } else if (!await library.verifyDeliveryFile(file.file_id,file.version_id,signal)) {
          return {ok:false,summary:'文件「'+file.name+'」没有可交付的内容，已保留草稿。'}
        }
      } catch {
        signal.throwIfAborted()
        return {ok:false,hold:true,summary:'无法完整读取或核实文件「'+file.name+'」，已保留草稿。'}
      }
    }
    if (!checkSlides) return {ok:true,summary:'已回读 '+versions.length+' 个交付文件，文件非空，版本和校验值一致。'}
  }
  if (checkText) {
    if (!single) return {ok:false,summary:'还没有唯一可核对的交付版本，已保留草稿。'}
    const source = {artifactId:single.artifact_id, versionId:single.version_id, unit:'line' as const}
    if (!checkSlides && /\.(?:md|markdown|txt)$/iu.test(single.name)) {
      try {
        const limit = 1024 * 1024
        const version = library.versionValueFor(single.file_id, single.version_id)
        if (version.bytes > limit) return {ok:false,hold:true,summary:'文件超过 1 MiB，暂时无法完整核对，已保留草稿。'}
        signal.throwIfAborted()
        const page = await library.readVersionBytes(single.file_id, single.version_id, 0, limit)
        signal.throwIfAborted()
        if (!page.eof || page.sha256 !== single.sha256 || store.artifactRecord(single.artifact_id)?.version_id !== single.version_id)
          return {ok:false,hold:true,summary:'交付文件已变化，请重新核对。'}
        const text = new TextDecoder('utf-8',{fatal:true}).decode(Buffer.from(page.bytesBase64,'base64'))
        if (text.includes('\0')) throw new Error('binary')
        if (!text.trim()) return {ok:false,summary:'文件没有可交付的内容，已保留草稿。'}
        return checkReadback(source, text.split(/\r\n?|\n/u), items)
      } catch {
        signal.throwIfAborted()
        return {ok:false,hold:true,summary:'无法完整读取这版文件，尚未核对交付要求。'}
      }
    }
    if (!checkSlides && !/\.pptx$/iu.test(single.name)) return {
      ok:false,hold:true,summary:'这份文件暂时无法逐项核对文字，已保留草稿，需人工检查。',
    }
  }
  const decks = versions.filter(row => row && /\.pptx$/iu.test(row.name))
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
      || store.translation.intent(owner, task.task_id)?.revision !== frame?.revision
      || (baseline && baseline.fileSelectionRevision !== library.selection(task.task_id).revision)) {
      return {ok:false,summary:'核对期间要求或文件已变化，请使用最新版本。'}
    }
    const structural = deckCheck(actual, { pages: expected ?? actual.pages, lockFirst,
      ...(first ? { original: first } : {}) })
    if (!structural.ok || !checkText) return structural
    const wording = checkReadback({artifactId:deck.artifact_id,versionId:deck.version_id,unit:'slide'},
      actual.slides ?? [],items)
    if (wording.ok && actual.images?.length && items.some(i=>i.test==='absent')) {
      return {ok:false,hold:true,summary:'第 '+actual.images.join('、')+' 页含图片，只核对了文字层。图片内的敏感内容尚未核实，已保留草稿。'}
    }
    return wording.ok ? { ...wording,summary:structural.summary + wording.summary } : wording
  } catch {
    signal.throwIfAborted()
    return {ok:false,summary:'无法读取并验证演示文稿，当前只能保留草稿。'}
  }
}
