import './build-desktop.mjs'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createRequire} from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const root=fileURLToPath(new URL('../',import.meta.url))
// Editors based on Electron can export these into their integrated terminals.
delete process.env.ELECTRON_RUN_AS_NODE
if(process.env.NODE_TLS_REJECT_UNAUTHORIZED==='0')delete process.env.NODE_TLS_REJECT_UNAUTHORIZED
const electron=createRequire(import.meta.url)('electron')
const smoke=process.argv.includes('--smoke')
const profile=smoke?fs.mkdtempSync(path.join(os.tmpdir(),'QueryShelf-test-')):null
const args=smoke?['scripts/smoke-desktop.cjs']:['desktop',...process.argv.slice(2)]
try{
  const env=smoke?{...process.env,QUERYSHELF_USER_DATA:profile}:process.env
  const child=spawn(electron,args,{cwd:root,env,stdio:'inherit'})
  const [code]=await once(child,'exit')
  process.exitCode=code??1
  if(smoke&&code===0){
    const rows=JSON.parse(fs.readFileSync(path.join(profile,'Library','.library.json'),'utf8'))
    if(Object.keys(rows).length!==1||!Object.values(rows)[0].body.includes('windows_saved'))throw Error('关闭时编辑未保存')
    console.log('Windows 桌面测试通过：加载、归档、中文剪贴板、导入、搜索、收藏、重载、回收站恢复、快捷键、关闭保存。')
  }
}finally{
  if(profile&&path.dirname(profile)===path.resolve(os.tmpdir())&&path.basename(profile).startsWith('QueryShelf-test-')){
    fs.rmSync(profile,{recursive:true,force:true,maxRetries:4})
  }
}
