import { execFile } from 'node:child_process'
import type { SlideManifest } from '../translation/assessment.ts'

/** Use the desktop's isolated Python interpreter. Follow the declared slide order, never the filenames. */
const inspect = String.raw`import sys, io, zipfile, hashlib, json, posixpath, xml.etree.ElementTree as ET
from urllib.parse import unquote
data = sys.stdin.buffer.read(52_428_801)
if len(data)>52_428_800: raise ValueError()
f = zipfile.ZipFile(io.BytesIO(data))
if len(f.infolist())>5000 or len(set(f.namelist()))!=len(f.namelist()): raise ValueError()
remaining=80_000_000
def read(name, xml=False):
    global remaining
    size=f.getinfo(name).file_size
    if size>remaining or (xml and size>4_000_000): raise ValueError()
    remaining-=size
    raw=f.read(name)
    if xml and (b'<!DOCTYPE' in raw.upper() or b'<!ENTITY' in raw.upper() or b'\x00' in raw): raise ValueError()
    return raw
def relationships(name):
    rel=posixpath.join(posixpath.dirname(name),'_rels',posixpath.basename(name)+'.rels')
    if rel not in f.namelist(): return {},b''
    raw=read(rel,True)
    links={}
    for entry in ET.fromstring(raw):
        if entry.get('TargetMode')=='External': continue
        key=entry.attrib['Id']
        if key in links: raise ValueError()
        target=posixpath.normpath(posixpath.join(posixpath.dirname(name),unquote(entry.attrib['Target']))).lstrip('/')
        if target.startswith('..'): raise ValueError()
        links[key]=target
    return links,raw
root='ppt/presentation.xml'
index=ET.fromstring(read(root,True)).find('{*}sldIdLst')
targets,_=relationships(root)
if index is None or not 1<=len(index)<=500: raise ValueError()
seen=set()
hidden=[]
second=''
slides=[]
images=[]
for i,item in enumerate(index,1):
    key=next(v for k,v in item.attrib.items() if k.endswith('}id'))
    name=targets[key]
    if name in seen or not name.startswith('ppt/slides/'): raise ValueError()
    seen.add(name)
    raw=read(name,True)
    page=ET.fromstring(raw)
    if not page.tag.endswith('}sld'): raise ValueError()
    if page.get('show','1') in ('0','false','off'): hidden.append(i)
    if i==1:
        refs,rel=relationships(name)
        first=hashlib.sha256(raw)
        first.update(rel)
        for part in sorted(set(refs.values())): first.update(hashlib.sha256(read(part)).digest())
    if page.findall('.//{*}pic') or page.findall('.//{*}blip'): images.append(i)
    paragraphs=page.findall('.//{*}p')
    text='\n'.join(''.join(t.text or '' for t in p.iterfind('.//{*}t')) for p in paragraphs or [page])
    slides.append(text)
    if i==2: second=text
print(json.dumps(dict(pages=len(index),hidden=hidden,first=first.hexdigest(),second=second,slides=slides,images=images),ensure_ascii=False))`

export async function slideManifest(bytes: Uint8Array, executable: string, signal?: AbortSignal): Promise<SlideManifest> {
  return new Promise((resolve, reject) => {
    const child = execFile(executable, ['-I', '-B', '-c', inspect], { signal, maxBuffer: 4_000_000, timeout: 15000 }, (err, stdout) => {
      if (err) { reject(new Error('无法回读演示文稿。')); return }
      try { resolve(JSON.parse(stdout) as SlideManifest) } catch { reject(new Error('演示文稿结构不可核对。')) }
    })
    child.stdin?.on('error', reject)
    child.stdin?.end(bytes)
  })
}
