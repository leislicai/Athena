import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { AthenaOfficeRuntimeValue, AthenaScheduleFile } from '../../contracts/types.ts'
import type { LibraryStore } from './store.ts'

/** Render only data, never model-provided programs, formulas or paths. */
export async function exportSchedule(library: LibraryStore, office: () => Promise<AthenaOfficeRuntimeValue>,
  title: string, format: 'md' | 'xlsx' | 'docx', body: string): Promise<AthenaScheduleFile> {
  if (!body.trim()) throw new Error('定时任务没有可生成附件的正文。')
  const directory = await mkdtemp(join(tmpdir(), 'athena-result-'))
  try {
    const name = (title.replace(/[/\\:\x00-\x1f]/gu, '_').slice(0, 80) || 'Athena') + '.' + format
    const path = join(directory, 'result.' + format)
    const input = join(directory, 'body.md')
    await writeFile(input, body)
    if (format !== 'md') {
      const { python } = await office()
      await promisify(execFile)(python.executable, ['-I', '-B', '-c', RENDER, python.packages, input, path], { timeout: 30000 })
    }
    const { file, version } = await library.importFile(format === 'md' ? input : path, name, 'schedule')
    // Scheduled attachments bypass the interactive work report. Verify the saved version here.
    if (!await library.verifyDeliveryFile(file.fileId, version.versionId)) throw new Error('定时任务附件为空。')
    return { fileId: file.fileId, versionId: version.versionId, name }
  } finally { await rm(directory, { recursive: true, force: true }) }
}

const RENDER = String.raw`import sys,re
sys.path.insert(0,sys.argv[1])
lines=open(sys.argv[2],encoding='utf-8').read().splitlines()
out=sys.argv[3]
if out.endswith('.docx'):
    from docx import Document
    doc=Document()
    for line in lines:
        heading=re.match(r'^(#{1,6}) (.*)',line)
        if heading: doc.add_heading(heading[2],len(heading[1]))
        else: doc.add_paragraph(line.replace('**',''))
    doc.save(out)
else:
    from openpyxl import Workbook
    from openpyxl.utils import get_column_letter
    from openpyxl.styles import Alignment
    book=Workbook()
    sheet=book.active
    for i,line in enumerate([s for s in lines if not re.fullmatch(r'[\s:|\-]+',s)],1):
        cells=line.strip().strip('|').split('|')
        for j,text in enumerate(cells,1):
            cell=sheet.cell(i,j,text.strip())
            cell.data_type='s'
            cell.alignment=Alignment(wrap_text=True,vertical='top')
            sheet.column_dimensions[get_column_letter(j)].width=32
    book.save(out)`
