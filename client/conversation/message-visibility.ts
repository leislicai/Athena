/** Whether an assistant transcript row has text or another visible card. */
export function hasVisibleAssistantContent(text: string, artifactCount: number, otherCardCount: number): boolean {
  return text !== '' || artifactCount > 0 || otherCardCount > 0
}
