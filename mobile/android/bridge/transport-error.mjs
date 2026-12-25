/** Minimal non-network error adapter for the standalone lab's unused directory-move paths. */
export class RemoteError extends Error {
  constructor(code,message,details,options){
    super(message,options)
    this.code=code
    this.details=details
  }
}
