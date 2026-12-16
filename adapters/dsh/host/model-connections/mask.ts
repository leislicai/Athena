/** Mask model credentials before returning their preview to the client. */

/** @param value - resolved credential. @returns fixed-length masked preview. */
export function maskSecret(value: string): string {
  const chars = [...value]
  if (chars.length >= 16) return `${chars.slice(0, 5).join('')}••••••••${chars.slice(-4).join('')}`
  if (chars.length >= 8) return `••••••••${chars.slice(-2).join('')}`
  return '••••••••'
}
