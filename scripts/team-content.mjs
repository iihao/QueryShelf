#!/usr/bin/env node
// Create and populate a private QueryShelf team content repository.
// This script is local-only: it reads the personal QueryShelf library and writes
// normalized resource files. It never uploads anything; commit and push with Git.
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {TEAM_FORMAT,TEAM_SCHEMA,TEAM_MANIFEST,normalizeTeamPayload} from '../src/teamCore.js'

const usage=`QueryShelf team content\n\n  node scripts/team-content.mjs init --dir <team-repo> [--name <name>]\n  node scripts/team-content.mjs export --dir <team-repo> [--library <personal-library>] [--all] [--include-referenced]\n  node scripts/team-content.mjs validate --dir <team-repo>\n\nDefault export includes DDL snippets, standard rules, shared codebooks and codebook bindings.\nPersonal SQL/Markdown, favorites, AI chats, settings and credentials are not exported.\n`
const args=process.argv.slice(2)
const command=args[0]
const flag=(name)=>args.includes(name)
const value=(name,fallback='')=>{const i=args.indexOf(name);return i>=0&&i+1<args.length?args[i+1]:fallback}
const kinds=new Set(['SQL','MD','HTML','JSON'])
const safeID=value=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(value)
const defaultLibrary=process.platform==='win32'
 ? path.join(process.env.QUERYSHELF_USER_DATA||path.join(process.env.APPDATA||path.join(os.homedir(),'AppData','Roaming'),'QueryShelf'),'Library')
 : path.join(os.homedir(),'Library','Application Support','QueryShelf','Library')
const sha=x=>crypto.createHash('sha256').update(x).digest('hex')

async function exists(file){try{await fs.access(file);return true}catch{return false}}
async function readJSON(file,fallback){
 try{return JSON.parse(await fs.readFile(file,'utf8'))}catch(e){if(e.code==='ENOENT'&&fallback!==undefined)return fallback;throw new Error(`${path.basename(file)} 无法读取：${e.message}`)}
}
async function writeJSON(file,value){
 await fs.mkdir(path.dirname(file),{recursive:true})
 await fs.writeFile(file,JSON.stringify(value,null,2)+'\n')
}
function manifest(dir,name){
 const now=new Date().toISOString()
 return {format:TEAM_FORMAT,schemaVersion:TEAM_SCHEMA,teamName:name,createdAt:now}
}
async function checkManifest(dir){
 const m=await readJSON(path.join(dir,TEAM_MANIFEST))
 if(m.format!==TEAM_FORMAT||m.schemaVersion!==TEAM_SCHEMA||!m.teamName)throw new Error('团队清单无效：需要 queryshelf-team v1 和 teamName')
 return m
}

async function init(){
 const dir=value('--dir')
 if(!dir)throw new Error('缺少 --dir')
 const full=path.resolve(dir)
 await fs.mkdir(full,{recursive:true})
 for(const sub of ['rows','standards','codebooks','bindings','lineage'])await fs.mkdir(path.join(full,sub),{recursive:true})
 const manifestFile=path.join(full,TEAM_MANIFEST)
 if(await exists(manifestFile))console.log('已存在团队清单，保持原样：'+manifestFile)
 else await writeJSON(manifestFile,manifest(full,value('--name','QueryShelf 团队资料')))
 const attrs=path.join(full,'.gitattributes')
 if(!await exists(attrs))await fs.writeFile(attrs,'* text=auto eol=lf\n*.json text eol=lf\n*.sql text eol=lf\n*.md text eol=lf\n')
 const ignore=path.join(full,'.gitignore')
 if(!await exists(ignore))await fs.writeFile(ignore,'.DS_Store\n*.tmp\n*.swp\n')
 const readme=path.join(full,'README.md')
 if(!await exists(readme))await fs.writeFile(readme,'# QueryShelf 团队内容库\n\n这是 QueryShelf 的**私有团队知识库**，不要把本仓库设为公开。\n\n- `rows/`：共享 SQL/DDL 片段（一文件一资源）\n- `standards/`：标准口径\n- `codebooks/`：共享码表\n- `bindings/`：字段与码表绑定\n- `lineage/`：手动血缘\n\n每台电脑保留完整本地克隆。QueryShelf 平时只读本地仓库；点击「团队同步」时才执行 Git 同步。\n格式说明见公开外壳仓库的 `docs/team-sync.md`。\n')
 const gitDir=path.join(full,'.git')
 if(!flag('--no-git')&&!await exists(gitDir)){
  const r=spawnSync('git',['init','-b','main'],{cwd:full,encoding:'utf8'})
  if(r.status===0)console.log('已初始化 Git 仓库（main）')
  else console.log('提示：系统未初始化 Git，请在克隆到 GitHub 前自行执行 git init')
 }
 console.log('私有团队内容库已准备：'+full)
}

function normalizedRow(row){
 if(!row||!safeID(row.id)||!kinds.has(row.kind)||typeof row.name!=='string'||!row.name.trim()||typeof row.body!=='string'||!row.body.trim())throw new Error('片段格式无效')
 return {schemaVersion:1,id:row.id,kind:row.kind,name:row.name,body:row.body,raw:typeof row.raw==='string'?row.raw:row.body,ddl:row.ddl===true,time:Number(row.time)||0,...(Number.isFinite(Number(row.modified))?{modified:Number(row.modified)}:{})}
}
function normalizedRule(rule){
 if(!rule||!safeID(rule.id)||typeof rule.name!=='string'||!rule.name.trim()||typeof rule.sql!=='string'||!rule.sql.trim())throw new Error('口径格式无效')
 return {id:rule.id,name:rule.name,sql:rule.sql,aliases:Array.isArray(rule.aliases)?rule.aliases.filter(Boolean):[],note:typeof rule.note==='string'?rule.note:'',enabled:rule.enabled!==false}
}
function normalizedBook(book){
 if(!book||!safeID(book.id)||typeof book.name!=='string'||!book.name.trim()||!Array.isArray(book.items))throw new Error('码表格式无效')
 return {id:book.id,name:book.name,items:book.items.filter(x=>x&&typeof x.value==='string'&&typeof x.label==='string').map(x=>({value:x.value,label:x.label})),source:typeof book.source==='string'?book.source:''}
}

async function exportLibrary(){
 const dir=value('--dir')
 if(!dir)throw new Error('缺少 --dir')
 const root=path.resolve(dir)
 await checkManifest(root)
 const library=path.resolve(value('--library',defaultLibrary))
 const libraryIndex=await readJSON(path.join(library,'.library.json'))
 const allRows=Array.isArray(libraryIndex)?libraryIndex:Object.values(libraryIndex||{})
 const standards=await readJSON(path.join(library,'.standards.json'),[])
 const enumStore=await readJSON(path.join(library,'.field-enums.json'),{version:2,books:[],bindings:{}})
 const lineageStore=await readJSON(path.join(library,'.lineage.json'),{version:1,rows:{}})
 const includeAll=flag('--all')
 let selected=allRows.filter(r=>r&&r.kind&&(includeAll||r.ddl===true))
 if(flag('--include-referenced')){
  const ids=new Set(selected.map(r=>r.id))
  for(const id of Object.keys(lineageStore.rows||{})){
   if(ids.has(id))continue
   const row=allRows.find(r=>r.id===id)
   if(row){selected.push(row);ids.add(id)}
  }
 }
 const stats={rows:0,standards:0,books:0,bindings:0,lineage:0,skipped:0}
 const rowIds=new Set()
 for(const row of selected){
  try{
   const clean=normalizedRow(row);rowIds.add(clean.id)
   await writeJSON(path.join(root,'rows',clean.id+'.json'),clean);stats.rows++
  }catch(e){console.warn('跳过片段：'+e.message);stats.skipped++}
 }
 for(const rule of Array.isArray(standards)?standards:[]){
  try{const clean=normalizedRule(rule);await writeJSON(path.join(root,'standards',clean.id+'.json'),clean);stats.standards++}
  catch(e){console.warn('跳过口径：'+e.message);stats.skipped++}
 }
 const books=Array.isArray(enumStore?.books)?enumStore.books:[]
 const bookIds=new Set()
 for(const book of books){
  try{const clean=normalizedBook(book);bookIds.add(clean.id);await writeJSON(path.join(root,'codebooks',clean.id+'.json'),clean);stats.books++}
  catch(e){console.warn('跳过码表：'+e.message);stats.skipped++}
 }
 for(const [key,bookId] of Object.entries(enumStore?.bindings||{})){
  if(!bookIds.has(bookId))continue
  try{
   JSON.parse(key)
   await writeJSON(path.join(root,'bindings',sha(key)+'.json'),{schemaVersion:1,key,bookId});stats.bindings++
  }catch{stats.skipped++}
 }
 for(const [id,spec] of Object.entries(lineageStore?.rows||{})){
  if(!rowIds.has(id)||!spec||typeof spec!=='object')continue
  const upstream=Array.isArray(spec.upstream)?spec.upstream.map(String):[],downstream=Array.isArray(spec.downstream)?spec.downstream.map(String):[]
  await writeJSON(path.join(root,'lineage',id+'.json'),{schemaVersion:1,rowId:id,upstream,downstream});stats.lineage++
 }
 console.log('本地导出完成（尚未提交或上传）：')
 for(const [k,v] of Object.entries(stats))console.log(`  ${k}: ${v}`)
 console.log('下一步：在私有仓库中检查 git diff，然后 commit / push。')
}

async function validate(){
 const dir=value('--dir')
 if(!dir)throw new Error('缺少 --dir')
 const root=path.resolve(dir),m=await checkManifest(root)
 const payload={configured:true,path:root,manifest:m,state:{},rows:[],standards:[],books:[],bindings:{},lineage:{},problems:[]}
 const errors=[]
 for(const sub of ['rows','standards','codebooks','bindings','lineage']){
  const full=path.join(root,sub)
  if(!await exists(full))continue
  for(const name of (await fs.readdir(full)).sort()){
   if(!name.endsWith('.json'))continue
   try{
    const v=await readJSON(path.join(full,name)),id=name.slice(0,-5)
    if(!safeID(id))throw new Error('文件名不是安全资源 ID')
    if(sub==='rows'){if(v.id!==id)throw new Error('id 与文件名不一致');payload.rows.push(v)}
    else if(sub==='standards'){if(v.id!==id)throw new Error('id 与文件名不一致');payload.standards.push(v)}
    else if(sub==='codebooks'){if(v.id!==id)throw new Error('id 与文件名不一致');payload.books.push(v)}
    else if(sub==='bindings'){if(typeof v.key!=='string'||typeof v.bookId!=='string')throw new Error('缺少 key/bookId');payload.bindings[v.key]=v.bookId}
    else if(sub==='lineage'){if(v.rowId!==id)throw new Error('rowId 与文件名不一致');payload.lineage[id]={upstream:v.upstream,downstream:v.downstream}}
   }catch(e){errors.push(`${sub}/${name}: ${e.message}`)}
  }
 }
 const checked=normalizeTeamPayload(payload)
 for(const [key,bookId] of Object.entries(payload.bindings))if(!payload.books.some(b=>b.id===bookId))errors.push('绑定引用了不存在的码表：'+key)
 if(errors.length){console.error(errors.join('\n'));process.exitCode=1;return}
 console.log('团队内容校验通过：'+root)
 console.log(`rows ${checked.rows.length} · standards ${checked.standards.length} · codebooks ${checked.books.length} · bindings ${Object.keys(checked.bindings).length} · lineage ${Object.keys(checked.lineage).length}`)
}

try{
 if(flag('--help')||command==='help'||!command){console.log(usage);process.exitCode=command?0:1}
 else if(command==='init')await init()
 else if(command==='export')await exportLibrary()
 else if(command==='validate')await validate()
 else{console.error('未知命令：'+command+'\n\n'+usage);process.exitCode=1}
}catch(e){console.error('错误：'+e.message);process.exitCode=1}
