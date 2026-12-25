import assert from 'node:assert/strict'
import test from 'node:test'
import {createCamera} from '../src/graphCamera.js'

const previous=globalThis.ResizeObserver
globalThis.ResizeObserver=class{
 constructor(callback){this.callback=callback}
 observe(element){this.element=element;element.resize=this.callback}
 disconnect(){delete this.element.resize}
}
test.after(()=>{if(previous)globalThis.ResizeObserver=previous;else delete globalThis.ResizeObserver})
function scene(options={}){
 const events=new Map(),attributes=new Map(),world={style:{}}
 const viewport={
  clientWidth:800,clientHeight:600,clientLeft:1,clientTop:1,
  getBoundingClientRect:()=>({left:40,top:60}),
  addEventListener:(name,fn)=>events.set(name,fn),
  removeEventListener:(name,fn)=>{if(events.get(name)===fn)events.delete(name)},
  setAttribute:(k,v)=>attributes.set(k,v),removeAttribute:k=>attributes.delete(k),
  hasAttribute:k=>attributes.has(k),closest:()=>null,focus(){},
  setPointerCapture(id){this.pointer=id},hasPointerCapture(id){return this.pointer===id},
  releasePointerCapture(){delete this.pointer}
 }
 const changes=[]
 const camera=createCamera(viewport,world,{
  bounds:{left:-300,top:-200,right:300,bottom:200},...options,
  onChange:state=>changes.push(state)
 })
 function fire(type,data={}){
  let prevented=false
  events.get(type)?.({target:viewport,timeStamp:500,deltaMode:0,deltaX:0,deltaY:0,
   button:0,pointerId:1,clientX:241,clientY:181,preventDefault:()=>{prevented=true},...data})
  return prevented
 }
 return {viewport,world,fire,camera,state:()=>changes.at(-1),changes}
}
const almost=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-8,actual+' != '+expected)

test('initial focus, fit, manual center and scale limits',()=>{
 const {camera,state,world}=scene({bounds:{left:-5000,right:5000,top:-100,bottom:100},focus:{x:300,y:0}})
 assert.deepEqual(state(),{x:190,y:300,scale:0.7})
 camera.fit()
 assert.deepEqual(state(),{x:400,y:300,scale:0.08})
 camera.zoom(100)
 assert.equal(state().scale,2)
 camera.center()
 assert.deepEqual(state(),{x:-200,y:300,scale:2})
 assert.match(world.style.transform,/translate\(-200px, 300px\) scale\(2\)/)
 camera.zoom(0)
 assert.equal(state().scale,2)
})
test('wheel zoom anchors at the pointer, accounting for viewport offset and border',()=>{
 const {state,fire}=scene()
 assert.deepEqual(state(),{x:400,y:300,scale:1})
 assert.ok(fire('wheel',{deltaY:-100}))
 assert.ok(state().scale>1)
 almost((200-state().x)/state().scale,-200)
 almost((120-state().y)/state().scale,-180)
 fire('wheel',{deltaY:1,deltaMode:1})
 assert.ok(state().scale<Math.exp(0.25))
})
test('two-finger pan retains its mode through momentum and pinch uses cumulative scale',()=>{
 const {state,fire}=scene()
 fire('wheel',{deltaX:8,deltaY:-23})
 fire('wheel',{deltaY:120,timeStamp:548})
 assert.deepEqual(state(),{x:392,y:203,scale:1})
 fire('wheel',{deltaY:-10,ctrlKey:true})
 const before=state().scale
 assert.ok(before>1)
 fire('gesturestart')
 fire('gesturechange',{scale:1.2})
 fire('gesturechange',{scale:1.5})
 almost(state().scale,before*1.5)
 fire('gestureend')
 assert.equal(fire('gesturechange',{scale:2}),false)
})
test('only blank drags pan, controls and text fields keep keyboard input',()=>{
 const {viewport,fire,state,camera,changes}=scene()
 const target={closest:()=>true}
 assert.equal(fire('pointerdown',{target}),false)
 assert.equal(fire('keydown',{target,key:'+'}),false)
 assert.equal(fire('wheel',{target,deltaY:120}),false)
 assert.ok(fire('pointerdown'))
 assert.ok(viewport.hasAttribute('data-panning'))
 fire('pointermove',{pointerId:2,clientX:100})
 assert.equal(changes.length,1)
 fire('pointermove',{clientX:300,clientY:220})
 assert.deepEqual(state(),{x:459,y:339,scale:1})
 fire('pointerup')
 assert.equal(viewport.hasAttribute('data-panning'),false)
 assert.ok(fire('keydown',{key:'ArrowRight'}))
 assert.equal(state().x,409)
 assert.equal(fire('keydown',{key:'f',metaKey:true}),false)
 fire('pointerdown')
 camera.destroy()
 assert.equal(viewport.pointer,undefined)
 assert.equal(viewport.resize,undefined)
 assert.equal(fire('keydown',{key:'+'}),false)
 assert.equal(fire('wheel',{deltaY:-120}),false)
})
test('restored positions keep the same world center after resize, overview refits',()=>{
 const initial={x:100,y:42,scale:0.85}
 const {viewport,camera,state}=scene({initial})
 assert.deepEqual(state(),initial)
 viewport.clientWidth=0;viewport.resize()
 assert.deepEqual(state(),initial)
 viewport.clientWidth=1200;viewport.resize()
 assert.deepEqual(state(),{x:300,y:42,scale:0.85})
 camera.fit()
 viewport.clientWidth=348;viewport.resize()
 assert.deepEqual(state(),{x:174,y:300,scale:0.5})
})
test('asymmetric graphs are centered inside the available canvas when they fit',()=>{
 const {state}=scene({bounds:{left:-500,right:100,top:-110,bottom:110}})
 assert.deepEqual(state(),{x:600,y:300,scale:1})
})
