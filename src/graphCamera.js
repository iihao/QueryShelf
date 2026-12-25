// Screen point = world point * scale + (x, y). Only this viewport handles
// gestures, so a second graph, dialog or search field keeps its own controls.
const clamp=(value,min,max)=>Math.max(min,Math.min(max,value))
const ignored='[data-camera-ignore],input,textarea,select,[contenteditable="true"]'
const interactive=ignored+',button,a,label,summary,[role="button"],[role="link"],[data-node],.graphNode,.node'

export function createCamera(viewport,world,{bounds,focus={x:0,y:0},onChange,initial}){
 const {left,top,right,bottom}=bounds
 const restored=initial&&[initial.x,initial.y,initial.scale].every(Number.isFinite)
 let x=restored?initial.x:0,y=restored?initial.y:0,scale=restored?initial.scale:1
 let mode=restored?'manual':'auto',width=0,height=0,drag=null,gesture=null,destroyed=false
 const autoTab=!viewport.hasAttribute('tabindex')
 if(autoTab)viewport.tabIndex=0
 const listeners=[]
 function listen(type,fn){
  viewport.addEventListener(type,fn,{passive:false})
  listeners.push(()=>viewport.removeEventListener(type,fn))
 }
 function draw(){
  if(destroyed)return
  scale=clamp(scale,0.08,2)
  world.style.transform='translate('+x+'px, '+y+'px) scale('+scale+')'
  onChange?.({x,y,scale})
 }
 function frame(all){
  mode=all?'fit':'auto'
  const padding=Math.min(24,width/8,height/8)
  const ideal=Math.min((width-2*padding)/Math.max(1,right-left),(height-2*padding)/Math.max(1,bottom-top))
  scale=all?clamp(ideal,0.08,2):ideal<0.62?0.7:Math.min(1,ideal)
  // Fit small graphs in full. When the minimum readable scale clips a large
  // graph, keep the focus in view without leaving a whole side empty.
  function align(size,lo,hi,target){
   const a=padding-lo*scale,b=size-padding-hi*scale
   return all||a<=b?(a+b)/2:clamp(size/2-target*scale,Math.min(a,b),Math.max(a,b))
  }
  x=align(width,left,right,focus.x)
  y=align(height,top,bottom,focus.y)
  draw()
 }
 function resize(){
  const w=viewport.clientWidth,h=viewport.clientHeight
  if(!w||!h||w===width&&h===height)return
  if(width&&height){x+=(w-width)/2;y+=(h-height)/2}
  width=w;height=h
  if(mode==='manual')draw()
  else frame(mode==='fit')
 }
 function center(){
  mode='manual'
  x=width/2-focus.x*scale;y=height/2-focus.y*scale
  draw()
 }
 function pan(dx,dy){
  mode='manual'
  x+=dx;y+=dy
  draw()
 }
 function zoom(factor,px=width/2,py=height/2){
  if(!Number.isFinite(factor)||factor<=0)return
  const next=clamp(scale*factor,0.08,2)
  if(next===scale)return
  mode='manual'
  x=px+(x-px)*next/scale;y=py+(y-py)*next/scale
  scale=next
  draw()
 }
 function point(e){
  const rect=viewport.getBoundingClientRect()
  return Number.isFinite(e.clientX)&&Number.isFinite(e.clientY)
   ?[e.clientX-rect.left-viewport.clientLeft,e.clientY-rect.top-viewport.clientTop]
   :[width/2,height/2]
 }
 function release(){
  if(!drag)return
  const id=drag.id
  drag=null
  viewport.removeAttribute('data-panning')
  if(viewport.hasPointerCapture(id))viewport.releasePointerCapture(id)
 }
 listen('pointerdown',e=>{
  if(drag||gesture||e.button!==0||e.ctrlKey||e.target.closest(interactive))return
  e.preventDefault()
  viewport.focus({preventScroll:true})
  viewport.setPointerCapture(e.pointerId)
  drag={id:e.pointerId,x:e.clientX,y:e.clientY}
  viewport.setAttribute('data-panning','')
 })
 listen('pointermove',e=>{
  if(e.pointerId!==drag?.id)return
  const dx=e.clientX-drag.x,dy=e.clientY-drag.y
  drag.x=e.clientX;drag.y=e.clientY
  pan(dx,dy)
 })
 for(const type of ['pointerup','pointercancel','lostpointercapture']){
  listen(type,e=>{if(e.pointerId===drag?.id)release()})
 }
 // WheelEvent lacks a device type. Line/page events and stepped pixel deltas
 // usually come from wheels. Keep a continuous two-finger scroll in pan mode
 // even if its momentum happens to pass through one of those step sizes.
 let lastPan=-Infinity
 listen('wheel',e=>{
  if(e.target.closest(ignored))return
  e.preventDefault()
  if(gesture||drag)return
  const unit=e.deltaMode===1?16:e.deltaMode===2?height:1
  const dx=e.deltaX*unit,dy=e.deltaY*unit
  const stepped=e.deltaMode!==0||e.wheelDeltaY&&e.wheelDeltaY%120===0||Math.abs(dy)>=40&&[40,50].some(n=>dy%n===0)
  const pinch=e.ctrlKey||e.metaKey
  if(pinch||e.altKey||(!e.shiftKey&&!dx&&stepped&&e.timeStamp-lastPan>160)){
   zoom(Math.exp(-clamp(dy*(pinch?0.01:0.0025),-0.5,0.5)),...point(e))
  }else{
   lastPan=e.timeStamp
   if(e.shiftKey&&!dx)pan(-dy,0)
   else pan(-dx,-dy)
  }
 })
 // macOS WebKit emits cumulative gesture scales, unlike Ctrl+wheel deltas.
 listen('gesturestart',e=>{
  if(e.target.closest(ignored))return
  e.preventDefault()
  release()
  gesture={scale,point:point(e)}
 })
 listen('gesturechange',e=>{
  if(!gesture)return
  e.preventDefault()
  zoom(gesture.scale*e.scale/scale,...gesture.point)
 })
 listen('gestureend',e=>{if(gesture){e.preventDefault();gesture=null}})
 listen('keydown',e=>{
  if(e.target!==viewport||e.altKey||e.isComposing)return
  const step=e.shiftKey?120:50
  const keys={'+':()=>zoom(1.2),'=':()=>zoom(1.2),'-':()=>zoom(1/1.2),'0':()=>frame(true)}
  if(!e.metaKey&&!e.ctrlKey)Object.assign(keys,{
   Home:center,ArrowLeft:()=>pan(step,0),ArrowRight:()=>pan(-step,0),
   ArrowUp:()=>pan(0,step),ArrowDown:()=>pan(0,-step)
  })
  if(!Object.hasOwn(keys,e.key))return
  e.preventDefault()
  keys[e.key]()
 })
 const observer=new ResizeObserver(resize)
 observer.observe(viewport)
 resize()
 return {fit:()=>frame(true),center,zoom,destroy(){
  destroyed=true
  observer.disconnect()
  for(const remove of listeners)remove()
  release()
  if(autoTab)viewport.removeAttribute('tabindex')
 }}
}
