/** Public team collaboration boundary. Personal profiles do not register a provider. */
// DEV-030 future port only. No adapter, network service, or credential storage is installed.
export interface TeamTaskRef { readonly teamId: string; readonly teamTaskId: string; readonly teamRevision: number }
export interface TeamAssignment {
  readonly teamTaskId: string
  readonly revision: number
  readonly title: string
  readonly objective: string
}
export interface TeamSharedInput { readonly inputId: string; readonly title: string; readonly fileId?: string; readonly versionId?: string }
export interface TeamPortReceipt { readonly accepted: boolean; readonly revision?: number; readonly receiptId?: string }
export interface TeamProgressUpdate { readonly taskId: string; readonly executionId: string; readonly status: 'running' | 'blocked' | 'completed'; readonly summary: string }
export interface TeamArtifactDelivery { readonly teamTaskId: string; readonly artifactId: string; readonly versionId: string }
export interface TeamHandoffDraft { readonly teamTaskId: string; readonly summary: string; readonly artifactIds: readonly string[] }
export interface TeamTaskPort {
  receiveAssignment(ref: TeamTaskRef): Promise<TeamAssignment | undefined>
  getSharedInputs(ref: TeamTaskRef): Promise<readonly TeamSharedInput[]>
  reportProgress(input: TeamTaskRef & TeamProgressUpdate): Promise<TeamPortReceipt>
  deliverArtifact(input: TeamTaskRef & TeamArtifactDelivery): Promise<TeamPortReceipt>
  draftHandoff(input: TeamTaskRef & TeamHandoffDraft): Promise<TeamPortReceipt>
}
