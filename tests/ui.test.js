import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'
import {transformSync} from 'esbuild'
import {modelSettings} from '../src/modelSettings.js'

const root=new URL('../src/',import.meta.url)
const source=file=>readFileSync(new URL(file,root),'utf8')

test('shared UI tokens load before component styles and compile for both desktop shells',()=>{
 const html=source('index.html')
 const styles=[...html.matchAll(/<link rel="stylesheet" href="(.*?)">/g)].map(m=>m[1])
 assert.equal(styles[0],'tokens.css')
 assert.deepEqual(styles.toSorted(),readdirSync(root).filter(file=>file.endsWith('.css')).sort())
 const css=styles.map(source).join('\n')
 const declared=new Set([...(css+source('lineageView.js')).matchAll(/(--[\w-]+)\s*:/g)].map(m=>m[1]))
 for(const [,key] of css.matchAll(/var\((--[\w-]+)/g))assert.ok(declared.has(key),'missing '+key)
 assert.doesNotMatch(css,/^\s*(em|strong)\s*\{/m)
 assert.doesNotMatch(styles.slice(1).map(source).join('\n'),/#[a-f0-9]{6}(?:[a-f0-9]{2})?\b/i)
 const result=transformSync(css,{loader:'css',target:['chrome120','safari16.4'],logLevel:'silent'})
 assert.deepEqual(result.warnings.map(w=>w.text),[])
 const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1])
 assert.equal(new Set(ids).size,ids.length)
})

test('clearing a saved credential does not commit a different draft model or budget',()=>{
 const fields=new Map(),requests=[]
 const $=id=>{
  if(!fields.has(id))fields.set(id,{dataset:{},value:'',options:[{value:'600'}],replaceChildren(){},
   showModal(){this.open=true},close(){this.open=false;this.onclose()}})
  return fields.get(id)
 }
 const settings=modelSettings({$,send:(kind,payload)=>requests.push({kind,payload}),running:()=>false,changed(){}})
 const value={url:'https://example.invalid',model:'current',refBudget:600,remember:true}
 settings.receive('settings',value)
 settings.open()
 $('#model').value='draft'
 $('#secret').value='unsaved'
 $('#refBudget').value='1200'
 settings.receive('settings',value)
 assert.ok($('#config').open)
 $('#forget').onclick()
 $('#saveConfig').onclick()
 assert.deepEqual(requests,[{kind:'settings',payload:{...value,key:'',remember:false,forget:true}}])
 settings.receive('configured',{...value,remember:false})
 assert.equal($('#secret').value,'')
 assert.equal($('#config').open,false)
})
