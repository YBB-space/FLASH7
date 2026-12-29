/* Shared rules behind moved panels, chosen tabs, safety cards, serial replies and report lines. */
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const read=file=>fs.readFileSync(path.join(__dirname,'../scripts',file),'utf8');
const helpers=read('ui/shared/dom-helpers.js');
function sourceFunction(file,name){
 const match=read(file).match(new RegExp('^    (?:async )?function '+name+'\\([\\s\\S]*?^    \\}\\n','m'));
 assert.ok(match,name+' exists');return match[0];
}
class Node{
 constructor(name){this.name=name;this.children=[];this.parentNode=null;this.attributes={};this.classes=new Set();this.listeners={};this.checked=false;this.dataset={};
  this.classList={toggle:(n,on)=>on?this.classes.add(n):this.classes.delete(n),contains:n=>this.classes.has(n)};}
 get nextSibling(){const list=this.parentNode?.children||[];return list[list.indexOf(this)+1]||null;}
 remove(){if(this.parentNode)this.parentNode.children.splice(this.parentNode.children.indexOf(this),1);this.parentNode=null;}
 insertBefore(node,next){node.remove();this.children.splice(next?this.children.indexOf(next):this.children.length,0,node);node.parentNode=this;return node;}
 appendChild(node){return this.insertBefore(node,null);}
 setAttribute(name,value){this.attributes[name]=value;}
 addEventListener(type,listener){(this.listeners[type]||=[]).push(listener);}
 closest(selector){let node=this;while(node && !node.classes.has(selector.slice(1)))node=node.parentNode;return node;}
 dispatchEvent(event){event.target||=this;for(let node=this;node;node=event.bubbles?node.parentNode:null)(node.listeners[event.type]||[]).forEach(f=>f(event));return true;}
}
const names=parent=>parent.children.map(node=>node.name).join();
{
 const c=vm.createContext({});vm.runInContext(helpers,c);
 const home=new Node('home'),body=new Node('body'),[a,b,d]=['a','b','d'].map(n=>home.appendChild(new Node(n)));
 const portal={homeParent:null,homeNextSibling:null,mounted:false};
 assert.equal(c.restoreFromPortal(portal,b),false,'nothing to restore yet');
 assert.equal(c.moveToPortal(portal,b,body),true);assert.equal(names(home),'a,d');assert.equal(names(body),'b');
 assert.equal(c.moveToPortal(portal,b,body),false);assert.equal(portal.homeParent,home,'a second move keeps the first home');
 assert.equal(c.restoreFromPortal(portal,b),true);assert.equal(names(home),'a,b,d');
 assert.deepEqual({...portal},{homeParent:null,homeNextSibling:null,mounted:false});assert.equal(c.restoreFromPortal(portal,b),false);
 c.moveToPortal(portal,b,body);d.remove();c.restoreFromPortal(portal,b);assert.equal(names(home),'a,b','a sibling that left puts the node last');
 assert.equal(c.moveToPortal(portal,null,body),false);assert.equal(c.moveToPortal(portal,new Node('loose'),body),false);assert.equal(portal.mounted,false);
 c.returnNodeHome(a,null,null);assert.equal(names(home),'a,b','no remembered home leaves the node alone');
 c.markActiveButtons([a,b],node=>node===b);assert.ok(b.classes.has('is-active') && !a.classes.has('is-active'));
 assert.deepEqual([a.attributes,b.attributes],[{'aria-selected':'false'},{'aria-selected':'true'}]);
 c.markActiveButtons([a,b],node=>node===a,'aria-pressed');assert.equal(a.attributes['aria-pressed'],'true');assert.ok(!b.classes.has('is-active'));
 c.markActiveButtons(undefined,()=>true);
}
{
 const c=vm.createContext({});vm.runInContext(helpers,c);
 const overlay=new Node('overlay'),dialog=overlay.appendChild(new Node('dialog'));let closed=0;
 c.bindBackdropClose(overlay,()=>closed++);c.bindBackdropClose(null,()=>closed++);
 dialog.dispatchEvent({type:'click',bubbles:true});assert.equal(closed,0,'a click inside keeps the window open');
 overlay.dispatchEvent({type:'click',bubbles:true});assert.equal(closed,1);
 assert.equal(c.escapeHtmlText('<a href="x">\'&'),'&lt;a href=&quot;x&quot;&gt;&#39;&amp;');assert.deepEqual([null,undefined,0].map(c.escapeHtmlText),['','','0']);
}
{
 class Event{constructor(type,options){this.type=type;Object.assign(this,options);}}
 const c=vm.createContext({Event});vm.runInContext(helpers+sourceFunction('flash7-views.js','toggleInput'),c);
 const tile=new Node('tile'),pill=tile.appendChild(new Node('pill')),input=tile.appendChild(new Node('input'));pill.classes.add('pill-toggle');
 let changes=0,prevented=0;input.addEventListener('change',()=>changes++);
 c.bindToggleTile(tile,pill,input);
 const send=(node,type,more={})=>{const before=changes;node.dispatchEvent({type,bubbles:true,preventDefault:()=>prevented++,...more});return changes-before;};
 assert.equal(send(tile,'click'),1,'card click');assert.equal(input.checked,true);
 assert.equal(send(pill,'click'),1,'the pill inside the card must not flip twice');assert.equal(input.checked,false);
 for(const key of ['Enter',' ']){
  assert.equal(send(tile,'keydown',{key}),1,'one change per key press');
  assert.equal(send(tile,'keydown',{key,repeat:true}),0,'a held key counts once');
  assert.equal(send(pill,'keydown',{key}),0,'the browser turns this key into a click on the pill');
 }
 assert.equal(prevented,4,'keys on the card never scroll the page');assert.equal(send(tile,'keydown',{key:'a'}),0);
 c.bindToggleTile(null,null,input);c.bindToggleTile(tile,pill,null);assert.equal(send(tile,'click'),1,'a missing part binds nothing');
}
(async()=>{
 const run=async(call,{write=true,early,reply,...globals}={})=>{
  const lines=[],timers=[];
  const c=vm.createContext({serialAckWaiters:[],serialEnabled:true,serialConnected:true,serialWriter:{},serialTxEnabled:true,simEnabled:false,
   GYRO_ZERO_SERIAL_REPLY_TIMEOUT_MS:2100,LOADCELL_SERIAL_REPLY_TIMEOUT_MS:2200,MISSION_SERIAL_REPLY_TIMEOUT_MS:2300,reportSilentException(){},
   setTimeout:(run,ms)=>{const timer={run,ms,on:true};timers.push(timer);return timer;},clearTimeout:timer=>{timer.on=false;},...globals});
  c.serialWriteLine=async line=>{lines.push(line);if(early)c.dispatchSerialAck(...early);
   if(write)setImmediate(()=>{if(reply)c.dispatchSerialAck(...reply);timers.filter(t=>t.on).forEach(t=>t.run());});return write;};
  vm.runInContext(['removeSerialAckWaiter','settleSerialAckWaiter','cancelSerialAckWaiter','createSerialAckWaiter','matchSerialAck','requestSerialReply',
   'sendSerialCommandWithReply','dispatchSerialAck'].map(n=>sourceFunction('flash7-transport.js',n)).join('')+
   sourceFunction('flash7-hardware.js','sendGyroZeroCommand')+sourceFunction('flash7-hardware.js','sendLoadcellCommand')+
   sourceFunction('flash7-mission.js','sendMissionSerialAckCommand')+sourceFunction('flash7-command.js','sendBoardToggleCommand'),c);
  const result=await vm.runInContext(call,c);
  assert.equal(c.serialAckWaiters.length,0,'no waiter outlives its command');assert.ok(timers.every(t=>!t.on || result.reason==='SERIAL_TIMEOUT' || result.queued));
  return{...result,ms:timers[0]?.ms,lines};
 };
 const gyro="sendGyroZeroCommand('/gyro_zero')",load="sendLoadcellCommand('/loadcell_zero','OFFSET=')",mission="sendMissionSerialAckCommand('/end','SAVED',7000)";
 for(const [call,text,ms] of [[gyro,'gyro_zero_remote',2100],[load,'OFFSET=4',2200],[mission,'SAVED 2',7000]]){
  let r=await run(call,{reply:['ack',text]});assert.deepEqual([r.ok,r.reason,r.ms,r.lines.length],[true,text,ms,1]);
  r=await run(call,{reply:['ack','UNRELATED']});assert.deepEqual([r.ok,r.reason],[false,'SERIAL_TIMEOUT'],'another reply is not success');
  r=await run(call,{reply:['err','BUSY']});assert.deepEqual([r.ok,r.reason],[false,'BUSY']);
  r=await run(call,{write:false,early:['ack',text]});assert.deepEqual([r.ok,r.reason],[false,'SERIAL_WRITE_FAIL']);
  r=await run(call,{serialConnected:false});assert.deepEqual([r.ok,r.reason,r.lines.length],[false,'SERIAL_DISCONNECTED',0]);
  r=await run(call,{serialTxEnabled:false});assert.equal(r.reason,'SERIAL_TX_DISABLED');
 }
 const arm="sendBoardToggleCommand('armLock',true)";
 let r=await run(arm,{reply:['ack','STREAM=1 ARM_LOCK=1']});assert.deepEqual([r.ok,r.confirmed,r.ms],[true,true,1400]);
 r=await run(arm,{reply:['ack','STREAM=1 ARM_LOCK=0']});assert.deepEqual([r.ok,r.confirmed,r.reason],[true,false,'SERIAL_ACK_PENDING'],'the opposite state never confirms');
 r=await run(arm,{write:false,early:['ack','STREAM=1 ARM_LOCK=1']});assert.equal(r.confirmed,true,'the board answered although the write timed out');
 r=await run(arm,{write:false});assert.deepEqual([r.ok,r.reason],[false,'SERIAL_WRITE_FAIL']);

 const strokes=[],state={},context=new Proxy(state,{get:(target,key)=>key in target?target[key]:key==='createLinearGradient'?()=>({addColorStop(){}}):key==='measureText'?()=>({width:9}):
  (...args)=>{if(key==='beginPath')state.points=[];else if(key==='moveTo'||key==='lineTo')state.points.push([key,...args]);else if(key==='stroke')strokes.push([state.strokeStyle,state.points]);}});
 const c=vm.createContext({document:{createElement:()=>({getContext:()=>context})},canvasPngBytes:()=>vm.runInContext('new Uint8Array(1)',c)});
 vm.runInContext(sourceFunction('flash7-report.js','buildFlightTelemetryChartImages'),c);
 assert.equal(c.buildFlightTelemetryChartImages([0,1,2,3,4],[{series:[{color:'#123456',values:[1,2,'',3,4]}]}]).length,1);
 const halo=strokes.filter(s=>s[0]==='rgba(255,255,255,0.92)'),line=strokes.filter(s=>s[0]==='#123456');
 assert.equal(line.length,2,'a missing sample stays a gap');assert.deepEqual(halo.map(s=>s[1]),line.map(s=>s[1]),'halo and color follow one path');
 console.log('FLASH7 shared helpers: PASS (panel home, chosen buttons, one change per click or key, serial reply rules and limits, report lines)');
})().catch(error=>{console.error(error);process.exitCode=1;});
