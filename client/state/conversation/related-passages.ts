/** Lexical navigation in a single submitted source. These are offsets into
 * the unmodified text, never a judgement about the truth of a sentence. */
export type PassageMatch = readonly (readonly [number, number])[]

type Emit = (key:string, start:number, end:number, weight:number, lexical:boolean) => void

// Preserve punctuation inside numbers and identifiers. Do not split a calendar
// date, a percentage, a time or a flight number into smaller search hits.
const tokens = /([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+)|([+\-−]?[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{N}\p{M}]+(?:[-_][\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{N}\p{M}]+|[.:/,]\p{N}+)*[%％]?)|[.!?;。！？；\r\n]/gu
const minimum = 6

function scan(text:string, term:Emit, end:()=>void) {
  for (const match of text.matchAll(tokens)) {
    let start = match.index
    if (match[1]) {
      // Adjacent code points provide search keys without a segmentation model.
      let previous = ''
      for (const char of match[1]) {
        if (previous) term(previous+char,start-previous.length,start+char.length,2,true)
        previous=char
        start+=char.length
      }
    } else if (match[2]) {
      const key=match[2].normalize('NFC').toLowerCase()
      const lexical=/\p{L}/u.test(key)
      if (!lexical || key.length>=3 || /\p{N}/u.test(key))
        term(key,start,start+match[2].length,lexical ? Math.min(5,key.length-1) : 2,lexical)
    } else end()
  }
}

function searchTerms(text:string, query:string) {
  if (!text || text.length>120_000 || query.length>320 || query.trim().length<4) return
  const terms = new Set<string>()
  let words=false
  let maxScore=0
  scan(query,(key,_start,_end,weight,lexical)=>{
    words ||= lexical
    if (!terms.has(key)) maxScore+=weight+(terms.size ? 1 : 0)
    terms.add(key)
  },()=>{})
  return words && terms.size>=2 && maxScore>=minimum ? terms : undefined
}

export function canFindPassages(text:string, query:string) {
  return searchTerms(text,query)!==undefined
}

/** A click scans at most the host's submission limit. Keep the best five
 * locations, with each term scoring at most once within a passage. */
export function relatedPassages(text:string, query:string): PassageMatch[] {
  const terms=searchTerms(text,query)
  if (!terms) return []
  const best:{score:number;marks:PassageMatch}[]=[]
  const seen=new Set<string>()
  let score=0, words=false
  let marks:[number,number][]=[]

  function finish() {
    if (!marks.length) return
    // Two short Latin function words or three adjacent Han characters alone
    // are too weak to justify a jump away from the start of a document.
    if (words && seen.size>=2 && score>=minimum) {
      const at=best.findIndex(row=>row.score<score)
      if (at>=0 || best.length<5) {
        best.splice(at<0?best.length:at,0,{score,marks})
        if (best.length>5) best.pop()
      }
    }
    seen.clear()
    marks=[]
    score=0
    words=false
  }
  scan(text,(key,start,end,weight,lexical)=>{
    if (!terms.has(key)) return
    if (marks.length && end-marks[0]![0]>160) finish()
    const last=marks.at(-1)
    if (!seen.has(key)) {
      score+=weight
      if (last && start-last[1]<=2) score++
      seen.add(key)
    }
    words ||= lexical
    if (last && start<=last[1]) last[1]=end
    else marks.push([start,end])
  },finish)
  finish()
  return best.map(row=>row.marks)
}
