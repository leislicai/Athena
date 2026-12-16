/**
 * Copy refs.DEEPSEEK_API_KEY from one DSH home's .credentials.yaml into another's. Only that entry is copied;
 * the target's other refs and records stay as they are. The key is never printed. Stop both apps before running.
 * Run from the repository root: node --import tsx/esm <athena>/scripts/copy-model-key.mts <source DSH_HOME> <target DSH_HOME>
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

interface YamlDocument {
  has(key: string): boolean
  set(key: string, value: unknown): void
  setIn(path: readonly string[], value: unknown): void
  toString(): string
}

const CREDENTIALS = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'vendor', 'deepseek-harness', 'packages', 'credentials', 'credentials-local')
const { parseDocument } = createRequire(join(CREDENTIALS, 'package.json'))('yaml') as { parseDocument: (text: string) => YamlDocument }
const { CREDENTIALS_FILENAME, DOCUMENT_VERSION, parseCredentialsDocument } = await import(pathToFileURL(join(CREDENTIALS, 'src', 'index.ts')).href) as {
  CREDENTIALS_FILENAME: string
  DOCUMENT_VERSION: number
  parseCredentialsDocument: (text: string, filename: string) => { refs: Map<string, string> }
}

const [sourceHome, targetHome] = process.argv.slice(2)
if (sourceHome === undefined || targetHome === undefined) {
  console.error('usage: copy-model-key.mts <source DSH_HOME> <target DSH_HOME>')
  process.exit(2)
}
const sourceFile = join(sourceHome, CREDENTIALS_FILENAME)
const targetFile = join(targetHome, CREDENTIALS_FILENAME)
const key = parseCredentialsDocument(readFileSync(sourceFile, 'utf8'), sourceFile).refs.get('DEEPSEEK_API_KEY')
if (key === undefined) {
  console.error(`copy-model-key: ${sourceFile} has no refs.DEEPSEEK_API_KEY`)
  process.exit(1)
}
const document = parseDocument(existsSync(targetFile) ? readFileSync(targetFile, 'utf8') : '')
if (!document.has('version')) document.set('version', DOCUMENT_VERSION)
document.setIn(['refs', 'DEEPSEEK_API_KEY'], key)
const text = document.toString()
parseCredentialsDocument(text, targetFile)
mkdirSync(targetHome, { recursive: true, mode: 0o700 })
const temporary = `${targetFile}.${String(process.pid)}.tmp`
writeFileSync(temporary, text, { mode: 0o600 })
renameSync(temporary, targetFile)
chmodSync(targetFile, 0o600)
console.log(`copy-model-key: refs.DEEPSEEK_API_KEY written to ${targetFile}`)
