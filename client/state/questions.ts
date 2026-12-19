export { singleQuestion } from '../../contracts/clarification.ts'

export type Choice = {label:string;description?:string}
export type PendingQuestion = {
  token:number
  id?:string
  session:string
  title:string
  detail?:string
  options:readonly Choice[]
  submit:(answer:{choice:string}|{custom:string})=>void
}
export class QuestionQueue {
  private next=0
  private pending:readonly PendingQuestion[]=[]
  private readonly listeners=new Set<()=>void>()
  subscribe=(listener:()=>void)=>{this.listeners.add(listener);return ()=>{this.listeners.delete(listener)}}
  snapshot=()=>this.pending
  private update(value:readonly PendingQuestion[]) {
    this.pending=value
    this.listeners.forEach(fn=>fn())
  }
  add(question:Omit<PendingQuestion,'token'>) {
    const token=++this.next
    const remove=()=>this.update(this.pending.filter(item=>item.token!==token))
    this.update([...this.pending,{...question,token,submit:value=>{
      if(!this.pending.some(p=>p.token===token))return
      if('choice' in value ? !value.choice.trim() || !question.options.some(o=>o.label===value.choice) : !value.custom.trim())return
      remove()
      question.submit(value)
    }}])
    return remove
  }
}
