const lane = document.getElementById('lane')
let rowCursor = 0
const palette=[['#ffb4d0','#bd2264'],['#b7e3ff','#13628e'],['#bdecc7','#20713b'],['#ead2ff','#7636a1'],['#ffe4a3','#8c5b06'],['#b7f1e9','#166b60'],['#ffd1b7','#a74316']]
const rendered=new Set()
const pending=new Map()
function remember(id){rendered.add(id);if(rendered.size>2000)rendered.delete(rendered.values().next().value)}
function notify(event,phase,card){window.classroomOverlay?.notifyRendered?.({eventId:event.cursor,renderedAt:Date.now(),phase,
 presentation:card.mode,presentationRevision:'trailing-v3',humanRenderedAt:card.humanAt,parentReplayed:false,parentOutside:false,
 ...(event.isDemo?{isDemo:true}:{})})}
function unitRandom(){const n=Number(Math.random());return Number.isFinite(n)?Math.min(.999999,Math.max(0,n)):0}
function showEvent(event,durationSeconds,fontScale,mode){
 if(!event?.humanPost||!['paired','human_only'].includes(event.eventType))return
 if(event.eventType==='paired'&&!event.aiReply)return
 if(!event.isDemo&&rendered.has(event.cursor)){notify(event,'viewport_entered',{mode,humanAt:Date.now()});return}
 if(pending.has(event.cursor))return
 const paired=event.eventType==='paired'
 const delayed=paired&&mode!=='simultaneous'
 const interval=delayed?(mode==='staggered_random'?450+Math.floor(unitRandom()*301):600):0
 const offset=40
 const gap=9
 const element=document.createElement('div')
 element.className=`comment-item ${paired?'paired':''}`
 const card={element,mode,humanAt:Date.now(),timer:null}
 const colors=palette[rowCursor%palette.length]
 element.style.setProperty('--travel-time',`${durationSeconds}s`)
 element.style.setProperty('--font-scale',String(fontScale))
 element.style.setProperty('--human-color',colors[0]);element.style.setProperty('--ai-color',colors[1])
 element.style.setProperty('--reply-offset',`${offset}px`);element.style.setProperty('--reply-gap',`${gap}px`)
 const rows=Math.max(1,Math.floor(lane.clientHeight/(190*fontScale)))
 element.style.top=`${(rowCursor++%rows)*190*fontScale}px`
 const human=document.createElement('div');human.className='bubble human'
 const name=document.createElement('span');name.className='name';name.textContent=event.humanPost.authorDisplayName
 const text=document.createElement('span');text.className='text';text.textContent=event.humanPost.message
 human.append(name,text);element.append(human)
 let reply=null
 if(paired){
  reply=document.createElement('div');reply.className='bubble ai'
  const label=document.createElement('span');label.className='ai-label';label.textContent='学生AI'
  const message=document.createElement('span');message.className='text';message.textContent=event.aiReply.message
  reply.append(label,message)
  // Both bubbles are visible from creation. The reply enters later from the right.
  element.append(reply)
 }
 lane.append(element)
 pending.set(event.cursor,card)
 if(!event.isDemo)notify(event,'dom_added',card)
 // Solve lag = speed * interval, including the trailing footprint in travel distance.
 const baseDistance=lane.clientWidth+element.offsetWidth+40
 const lag=delayed?Math.min(180,baseDistance*interval/(durationSeconds*1000-interval)):0
 const distance=baseDistance+lag
 const delay=lag/distance*durationSeconds*1000
 element.style.setProperty('--reply-trail',`${lag}px`)
 element.style.setProperty('--exit-distance',`${-distance}px`)
 const acknowledge=()=>requestAnimationFrame(()=>{
  if(!element.isConnected)return
  if(!event.isDemo)remember(event.cursor)
  pending.delete(event.cursor)
  notify(event,'viewport_entered',card)
 })
 if(delayed){
  requestAnimationFrame(()=>{if(element.isConnected)card.humanAt=Date.now()})
  card.timer=setTimeout(()=>{card.timer=null;if(!element.isConnected)return;acknowledge()},delay+50)
 }else acknowledge()
 element.addEventListener('animationend',e=>{
  if(e.target!==element)return
  if(card.timer)clearTimeout(card.timer)
  if(pending.get(event.cursor)===card)pending.delete(event.cursor)
  element.remove()
 })
}
window.classroomOverlay.onEvents(({events,display,durationSeconds,fontScale})=>{
 const mode=['staggered','staggered_random'].includes(display)?display:'simultaneous'
 const seconds=Math.min(30,Math.max(5,Number(durationSeconds)||12)),scale=Math.min(1.6,Math.max(.7,Number(fontScale)||1))
 if(Array.isArray(events))events.forEach(ev=>showEvent(ev,seconds,scale,mode))
})
window.classroomOverlay?.onClear?.(()=>{for(const card of pending.values())if(card.timer)clearTimeout(card.timer);pending.clear();lane.innerHTML=''})
window.classroomOverlay?.windowReady?.('overlay')
