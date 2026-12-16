/** Exact-version PDF and Office text extraction using the Desktop-owned bundled runtimes. */

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { AthenaDocumentBlockValue } from '../../contracts/types.ts'
import type { AthenaOfficeRuntimeValue } from '../../contracts/types.ts'

const exec = promisify(execFile)
export const DOCUMENT_EXTRACTOR_NAME = 'athena-office-pdf'
export const DOCUMENT_EXTRACTOR_VERSION = '1'

export async function extractDocument(path: string, mimeType: string, name: string, runtime: AthenaOfficeRuntimeValue): Promise<readonly Omit<AthenaDocumentBlockValue, 'blockId' | 'ordinal'>[]> {
  if (mimeType === 'application/pdf' || name.toLowerCase().endsWith('.pdf')) return extractPdf(path)
  const extension = mimeType.includes('wordprocessingml') ? '.docx' : mimeType.includes('spreadsheetml') ? '.xlsx' : mimeType.includes('presentationml') ? '.pptx' : ''
  const result = await exec(runtime.python.executable, ['-I', '-B', '-c', OFFICE_PARSER, path, extension, runtime.python.packages], { maxBuffer: 32 * 1024 * 1024, timeout: 120_000 })
  const value = JSON.parse(result.stdout) as { blocks?: unknown }
  if (!Array.isArray(value.blocks)) throw new Error('Office parser returned an invalid block list')
  return value.blocks.map((candidate, index) => validateOfficeBlock(candidate, extension, index))
}

function validateOfficeBlock(value: unknown, extension: string, index: number): Omit<AthenaDocumentBlockValue, 'blockId' | 'ordinal'> {
  if (typeof value !== 'object' || value === null || !('kind' in value) || !('text' in value) || !('location' in value)
    || typeof value.kind !== 'string' || typeof value.text !== 'string' || typeof value.location !== 'object' || value.location === null) {
    throw new Error(`Office parser returned an invalid block at ${String(index)}`)
  }
  const location = value.location as Record<string, unknown>
  const expected = extension === '.docx' ? ['docx-paragraph', 'docx-table-cell'] : extension === '.xlsx' ? ['xlsx-range'] : ['pptx-shape']
  if (!expected.includes(String(location.kind))) throw new Error(`Office parser returned an invalid location at ${String(index)}`)
  const valid = location.kind === 'docx-paragraph' ? Number.isSafeInteger(location.paragraph)
    : location.kind === 'docx-table-cell' ? Number.isSafeInteger(location.table) && Number.isSafeInteger(location.row) && Number.isSafeInteger(location.cell)
      : location.kind === 'xlsx-range' ? typeof location.sheet === 'string' && typeof location.range === 'string' && location.formulaPolicy === 'formula-and-cached-value'
        : location.kind === 'pptx-shape' ? Number.isSafeInteger(location.slide) && Number.isSafeInteger(location.shapeId)
          : false
  if (!valid || !['paragraph', 'table', 'cell', 'slide', 'shape', 'text'].includes(value.kind)) throw new Error(`Office parser returned an invalid block location at ${String(index)}`)
  return { kind: value.kind as AthenaDocumentBlockValue['kind'], text: value.text, location: location as unknown as AthenaDocumentBlockValue['location'] }
}

async function extractPdf(path: string): Promise<readonly Omit<AthenaDocumentBlockValue, 'blockId' | 'ordinal'>[]> {
  const pdfjs = await import(import.meta.resolve('pdfjs-dist/legacy/build/pdf.mjs')) as {
    getDocument(options: { url: string; useSystemFonts: boolean }): { promise: Promise<{
      numPages: number
      getPage(page: number): Promise<{ getTextContent(): Promise<{ items: { str?: string }[] }> }>
    }> }
  }
  const document = await pdfjs.getDocument({ url: path, useSystemFonts: true }).promise
  const blocks: Omit<AthenaDocumentBlockValue, 'blockId' | 'ordinal'>[] = []
  for (let page = 1; page <= document.numPages; page += 1) {
    const content = await (await document.getPage(page)).getTextContent()
    const text = content.items.map(item => item.str ?? '').filter(Boolean).join(' ').trim()
    if (text) blocks.push({ kind: 'page', text, location: { kind: 'pdf-page', page } })
  }
  return blocks
}

const OFFICE_PARSER = String.raw`import json, sys
sys.path.insert(0, sys.argv[3])
path = sys.argv[1]
name = sys.argv[2].lower()
blocks = []
if name.endswith('.docx'):
    from docx import Document
    from docx.text.paragraph import Paragraph
    from docx.table import Table
    doc = Document(path)
    paragraph_index = 0
    table_index = 0
    for item in doc.iter_inner_content():
        if isinstance(item, Paragraph):
            if item.text.strip(): blocks.append({'kind':'paragraph','text':item.text,'location':{'kind':'docx-paragraph','paragraph':paragraph_index}})
            paragraph_index += 1
        elif isinstance(item, Table):
            for ri, row in enumerate(item.rows):
                for ci, cell in enumerate(row.cells):
                    text = '\n'.join(p.text for p in cell.paragraphs).strip()
                    if text: blocks.append({'kind':'cell','text':text,'location':{'kind':'docx-table-cell','table':table_index,'row':ri,'cell':ci}})
            table_index += 1
elif name.endswith('.xlsx'):
    from openpyxl import load_workbook
    formulas = load_workbook(path, data_only=False, read_only=True)
    cached = load_workbook(path, data_only=True, read_only=True)
    for sheet in formulas.worksheets:
        value_sheet = cached[sheet.title]
        for row in sheet.iter_rows():
            for cell in row:
                value = cell.value
                if value is None: continue
                value_text = str(value)
                if isinstance(value, str) and value.startswith('='):
                    cached_value = value_sheet[cell.coordinate].value
                    value_text = value + ' | cached: ' + ('' if cached_value is None else str(cached_value))
                blocks.append({'kind':'cell','text':value_text,'location':{'kind':'xlsx-range','sheet':sheet.title,'range':cell.coordinate,'formulaPolicy':'formula-and-cached-value'}})
    formulas.close(); cached.close()
elif name.endswith('.pptx'):
    from pptx import Presentation
    presentation = Presentation(path)
    for si, slide in enumerate(presentation.slides, start=1):
        for shape in slide.shapes:
            if getattr(shape, 'has_table', False):
                for ri, row in enumerate(shape.table.rows):
                    for ci, cell in enumerate(row.cells):
                        text = cell.text.strip()
                        if text: blocks.append({'kind':'cell','text':text,'location':{'kind':'pptx-shape','slide':si,'shapeId':shape.shape_id,'shapeName':shape.name,'cell':{'row':ri,'column':ci}}})
            elif getattr(shape, 'has_text_frame', False):
                for pi, paragraph in enumerate(shape.text_frame.paragraphs):
                    if paragraph.text.strip(): blocks.append({'kind':'shape','text':paragraph.text,'location':{'kind':'pptx-shape','slide':si,'shapeId':shape.shape_id,'shapeName':shape.name,'paragraph':pi}})
else:
    raise ValueError('unsupported Office file')
print(json.dumps({'blocks':blocks}, ensure_ascii=False))`
