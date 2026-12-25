#!/usr/bin/env node
// Build the browser bundle used by the Electron Windows shell.
// The macOS distribution remains the native Swift/WKWebView app built by build.sh.
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')
const source=path.join(root,'src')
const target=path.join(root,'desktop','dist')
fs.rmSync(target,{recursive:true,force:true})
fs.mkdirSync(target,{recursive:true})
await build({entryPoints:[path.join(source,'app.js')],bundle:true,minify:true,outfile:path.join(target,'app.js'),platform:'browser',format:'iife',target:['chrome120'],logLevel:'warning'})
for(const name of fs.readdirSync(source)){
 if(name.endsWith('.css')||['index.html','Brand.png','Notices.txt'].includes(name))fs.copyFileSync(path.join(source,name),path.join(target,name))
}
console.log('Electron renderer built → desktop/dist')
