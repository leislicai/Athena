import { zstdDecompressSync } from 'node:zlib'
import { TextDecoder } from 'node:util'
import { join } from 'node:path'

import { projectKey, scanZstdFrames } from './session-format.ts'

// Never pass concatenated frames to the single-frame decoder. It can silently
// stop after the header and accept an incomplete final frame.
function decodeFrames(input: Buffer): Buffer {
  const { frames, tornStart } = scanZstdFrames(input)
  if (tornStart !== undefined) throw new Error('会话压缩帧不完整')
  return Buffer.concat(frames.map(({ start, end }) => zstdDecompressSync(input.subarray(start, end))))
}

export function sessionFile(input: Buffer, file: string, folder: string, map: (path: string) => string) {
  const bytes = file.endsWith('.zstd') ? decodeFrames(input) : input
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  if (!text.endsWith('\n')) throw new Error('会话末行不完整')
  const lines = text.slice(0, -1).split('\n')
  const header = JSON.parse(lines[0]!)
  if (!header.id || header.type !== 'session' || header.version !== 4) throw new Error('无法识别会话头')
  for (let i = 1; i < lines.length; i++) JSON.parse(lines[i]!)
  if (header.cwd) {
    header.cwd = map(header.cwd)
    lines[0] = JSON.stringify(header)
  }
  return {
    path: join(header.cwd ? projectKey(header.cwd) : '_no-cwd', folder, file.replace(/\.zstd$/, '')),
    bytes: Buffer.from(lines.join('\n') + '\n'), records: lines.length - 1,
  }
}
