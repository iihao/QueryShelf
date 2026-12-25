#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import {fileURLToPath} from 'node:url'

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')
const dist=path.join(root,'dist')
const files=[]
if(fs.existsSync(dist))for(const name of fs.readdirSync(dist)){
 if(name.endsWith('.dmg'))files.push(path.join(dist,name))
}
const electron=path.join(dist,'electron')
if(fs.existsSync(electron))for(const name of fs.readdirSync(electron)){
 if(name.endsWith('-Setup.exe'))files.push(path.join(electron,name))
}
const sums=[]
for(const file of files){
 const hash=crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
 fs.writeFileSync(file+'.sha256',hash+'\n')
 sums.push(hash+'  '+path.basename(file))
}
if(sums.length){
 fs.writeFileSync(path.join(dist,'SHA256SUMS.txt'),sums.sort().join('\n')+'\n')
 console.log(sums.join('\n'))
}else{
 console.error('No release artifacts found under dist/')
 process.exitCode=1
}
