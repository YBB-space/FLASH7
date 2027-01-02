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

 // Pyro CH3 of ARAEA-I. A board that refuses an output must not look like one that ignited it.
 const pyro=async({reply,sent={ok:true,serialOk:true},usb=true,simEnabled=false}={})=>{
  const c=vm.createContext({serialAckWaiters:[],serialEnabled:usb,serialConnected:usb,simEnabled,reportSilentException(){},setTimeout:run=>setImmediate(run),clearTimeout:clearImmediate});
  vm.runInContext(['removeSerialAckWaiter','settleSerialAckWaiter','cancelSerialAckWaiter','createSerialAckWaiter','dispatchSerialAck'].map(n=>sourceFunction('flash7-transport.js',n)).join('')+
   sourceFunction('flash7-command.js','sendPyroCommand')+sourceFunction('flash7-command.js','sendCommandAwaitingAnswer'),c);
  c.sendCommand=async cmd=>{assert.equal(cmd.http,'/pyro_test?ch=3&ms=500');assert.equal(cmd.ser,cmd.http);if(reply)Promise.resolve().then(()=>c.dispatchSerialAck(...reply));return sent;};
  const result=await vm.runInContext("sendPyroCommand('/pyro_test?ch=3&ms=500',true)",c);
  assert.equal(c.serialAckWaiters.length,0,'no waiter outlives its command');return [result.ok,result.refused,result.reason];
 };
 for(const reason of ['PYRO BAD_ARGUMENT','SET BAD_PYRO_CH','PYRO_TEST SAFETY_MODE'])assert.deepEqual(await pyro({reply:['err',reason]}),[false,true,reason]);
 assert.deepEqual(await pyro({reply:['ack','PYRO_TEST CH=3 MS=500']}),[true,false,'']);
 assert.deepEqual(await pyro({reply:['err','SPI_FLASH_STATUS BUSY']}),[true,false,''],'the error of another command is no refusal');
 assert.deepEqual(await pyro(),[true,false,''],'without an answer the command only counts as sent');
 assert.deepEqual(await pyro({usb:false,sent:{ok:false,httpResult:{ok:false,status:400,reason:'BAD_PYRO_ARGUMENT'}}}),[false,true,'BAD_PYRO_ARGUMENT']);
 assert.deepEqual(await pyro({usb:false,sent:{ok:false,httpResult:{ok:false,status:0,reason:'TIMEOUT'}}}),[false,false,'TIMEOUT'],'no connection is no refusal');
 assert.deepEqual(await pyro({sent:{ok:false,serialOk:false,httpResult:{ok:false,status:0,reason:'TIMEOUT'}}}),[false,false,'TIMEOUT']);
 assert.deepEqual(await pyro({simEnabled:true,sent:{ok:true,reason:'SIM'}}),[true,false,'SIM']);
 {
  const channels=read('flash7-core.js').match(/const PYRO_CHANNELS = .*;/)[0]+'\n'+read('flash7-shell.js').match(/^    const ARAEA_PYRO(_LOADS)? = .*$/gm).join('\n')+'\n',shown=[];
  class Options extends Array{remove(){this.pop();}}
  const select={options:new Options(),value:'',add(o){this.options.push(o);},remove(){this.options.pop();}};
  const p=vm.createContext({single:true,isSingleStageMission:()=>p.single,el:{daqSequencePyroSelect:select},uiSettings:{daqSequencePyroChannel:1},pyroControlSelectedChannel:3,
   Option:function(text,value){this.text=text;this.value=value;},syncPyroControlChannelUi:ch=>shown.push(ch),PYRO_TEST_MS_RANGE:{min:10,max:30000},clampToRange:(r,v)=>Math.max(r.min,Math.min(r.max,v))});
  vm.runInContext(channels+['normalizePyroChannel','pyroChannelLabel','listedPyroChannelCount','getSequenceIgnitionChannel','isIgnitionChannelWrong','syncPyroChannelChoices','relayMaskName'].map(n=>sourceFunction('flash7-shell.js',n)).join('')+sourceFunction('flash7-command.js','buildTerminalCommand'),p);
  assert.deepEqual([0,1,2,3,4,9].map(v=>vm.runInContext(`normalizePyroChannel(${v},1)`,p)),[1,1,2,3,3,3],'a stored CH3 stays CH3');
  const list=(single,channel)=>{p.single=single;p.uiSettings.daqSequencePyroChannel=channel;vm.runInContext('syncPyroChannelChoices()',p);return Array.from(select.options,o=>o.text).join()+'='+select.value;};
  for(const stored of [1,2,3])assert.equal(list(true,stored),'PYRO1=1','ARAEA-I ignites on CH1 only, whatever is stored');
  assert.equal(shown.pop(),3,'ARAEA-I lists all three outputs in the pyro window');
  assert.deepEqual([1,2,3].map(ch=>vm.runInContext(`pyroChannelLabel(${ch})`,p)),['CH1 점화','CH2 Drogue','CH3 Main']);
  const wrong=set=>{Object.assign(p,{simEnabled:false,latestTelemetry:{sequence_pyro:2},single:true},set);return vm.runInContext('isIgnitionChannelWrong()',p);};
  assert.deepEqual([wrong({}),wrong({latestTelemetry:{sequence_pyro:3}}),wrong({latestTelemetry:{sequence_pyro:1}}),wrong({latestTelemetry:{}}),wrong({single:false}),wrong({simEnabled:true})],[true,true,false,false,false,false]);
  p.single=false;assert.equal(vm.runInContext('pyroChannelLabel(2)',p),'CH2','the other missions have no fixed loads');
  assert.equal(list(false,2),'PYRO1,PYRO2=2','two-stage missions keep two outputs');assert.equal(shown.pop(),1,'an output that is no longer listed is not left selected');
  assert.equal(list(false,3),'PYRO1,PYRO2,PYRO3=3','a set CH3 is never shown as CH2');
  assert.deepEqual([0,1,2,3,4,5,7,8].map(m=>vm.runInContext(`relayMaskName(${m})`,p)),['RLY?','RLY1','RLY2','RLY1+RLY2','RLY3','RLY1+RLY3','RLY1+RLY2+RLY3','RLY?']);
  const typed=text=>vm.runInContext(`buildTerminalCommand(${JSON.stringify(text)})`,p);
  assert.equal(typed('pyro 3 700').http,'/pyro_test?ch=3&ms=700');assert.equal(typed('PYRO').http,'/pyro_test?ch=1&ms=500');
  for(const wrong of ['PYRO 4 500','PYRO 0','PYRO 1.5','PYRO x'])assert.ok(typed(wrong).error&&!typed(wrong).http&&!typed(wrong).ser,wrong+' ignites no other output');
  const markup=fs.readFileSync(path.join(__dirname,'../ui/shared/document.html'),'utf8').match(/<button[^>]*data-pyro-modal-channel="\d"[^>]*>/g);
  assert.deepEqual(markup.map(tag=>tag.includes('data-single-stage-only')),[false,false,true]);
 }
 {
  // The forced mission really ejects: ARAEA-I keeps it for ground tests, away from a vehicle that waits for its launch.
  const v=vm.createContext({virtualMissionActive:false,sequenceActive:false,currentSt:0,localTplusActive:false,isReplayDataSourceActive:false,safetyModeEnabled:false,lockoutLatched:false,missionStandbyUiActive:false,single:true,isFirmwareSequenceRunningState:()=>false,isSingleStageMission:()=>v.single});
  vm.runInContext(['canStartForcedTimedMission','isForcedMissionKeptFromLaunch'].map(n=>sourceFunction('flash7-views.js',n)).join(''),v);
  const can=set=>{Object.assign(v,set);return vm.runInContext('canStartForcedTimedMission()',v);};
  assert.equal(can({}),true);assert.equal(can({missionStandbyUiActive:true}),false);assert.equal(can({single:false}),true,'two-stage missions keep their own rules');
 }

 const strokes=[],state={},context=new Proxy(state,{get:(target,key)=>key in target?target[key]:key==='createLinearGradient'?()=>({addColorStop(){}}):key==='measureText'?()=>({width:9}):
  (...args)=>{if(key==='beginPath')state.points=[];else if(key==='moveTo'||key==='lineTo')state.points.push([key,...args]);else if(key==='stroke')strokes.push([state.strokeStyle,state.points]);}});
 const c=vm.createContext({document:{createElement:()=>({getContext:()=>context})},canvasPngBytes:()=>vm.runInContext('new Uint8Array(1)',c)});
 vm.runInContext(sourceFunction('flash7-report.js','buildFlightTelemetryChartImages'),c);
 assert.equal(c.buildFlightTelemetryChartImages([0,1,2,3,4],[{series:[{color:'#123456',values:[1,2,'',3,4]}]}]).length,1);
 const halo=strokes.filter(s=>s[0]==='rgba(255,255,255,0.92)'),line=strokes.filter(s=>s[0]==='#123456');
 assert.equal(line.length,2,'a missing sample stays a gap');assert.deepEqual(halo.map(s=>s[1]),line.map(s=>s[1]),'halo and color follow one path');
 {
  // The one check behind every launch button: storage for all missions, GPS and battery for ARAEA-I on a real board.
  const g=vm.createContext({wrongPyro:false,isIgnitionChannelWrong:()=>g.wrongPyro,ARAEA_PYRO:{ignition:1},simEnabled:false,connOk:true,serialConnected:false,single:true,storage:{blocked:false,level:'ok'},latestTelemetry:{gps_fix:1,gps_age_ms:200,battery_v:null},toasts:[]});
  vm.runInContext('function isSingleStageMission(){return single;}function getSequenceStorageGuard(){return storage;}function showSequenceStorageGuardToast(){toasts.push("storage");}function showToast(text,tone,options){toasts.push(options.key);}'+
   read('flash7-storage.js').match(/^    const LAUNCH_LIMITS = .*$/m)[0]+'\n'+['getLaunchReadiness','getLaunchGuard','showLaunchGuardToast'].map(n=>sourceFunction('flash7-storage.js',n)).join(''),g);
  const kind=set=>{Object.assign(g,set);return vm.runInContext('getLaunchGuard().kind',g);};
  assert.equal(kind({}),'','a board that sends no voltage is not blocked');
  assert.equal(kind({latestTelemetry:{gps_fix:1,gps_age_ms:200,battery_v:7.4}}),'');assert.equal(kind({latestTelemetry:{gps_fix:1,gps_age_ms:200,battery_v:7.39}}),'battery');
  assert.equal(kind({latestTelemetry:{gps_fix:0,gps_age_ms:200}}),'gps');assert.equal(kind({latestTelemetry:{gps_fix:1,gps_age_ms:5001}}),'gps','an old position does not count');
  assert.equal(kind({latestTelemetry:{gps_fix:null,gps_age_ms:null}}),'gps','a board that says nothing about GPS is blocked');
  const ready={gps_fix:1,gps_age_ms:200};
  assert.equal(kind({latestTelemetry:{...ready,baro:0}}),'baro');assert.equal(kind({latestTelemetry:{...ready,baro:0},single:false}),'');
  assert.equal(kind({single:true,latestTelemetry:{...ready,baro:null}}),'','a ground board that does not pass the barometer on is not blocked');assert.equal(kind({latestTelemetry:{...ready,baro:1}}),'');
  vm.runInContext('latestTelemetry={gps_fix:1,gps_age_ms:0,baro:0};showLaunchGuardToast(getLaunchGuard())',g);assert.equal(g.toasts.join(),'launch-guard-baro');g.toasts.length=0;
  assert.equal(kind({latestTelemetry:{gps_fix:null,gps_age_ms:null},storage:{blocked:true,level:'red'}}),'storage');
  vm.runInContext('showLaunchGuardToast(getLaunchGuard());storage={blocked:false,level:"ok"};showLaunchGuardToast(getLaunchGuard());latestTelemetry={gps_fix:1,gps_age_ms:0,battery_v:7};showLaunchGuardToast(getLaunchGuard())',g);
  assert.equal(g.toasts.join(),'storage,launch-guard-gps,launch-guard-battery');
  assert.equal(kind({wrongPyro:true}),'pyro','an ejection output is never lit by the countdown');g.toasts=[];vm.runInContext('showLaunchGuardToast(getLaunchGuard())',g);assert.equal(g.toasts.join(),'launch-guard-pyro');g.wrongPyro=false;
  assert.equal(kind({latestTelemetry:{gps_fix:0,battery_v:6},single:false}),'','two-stage missions keep their own rules');
  assert.equal(kind({single:true,simEnabled:true}),'');assert.equal(kind({simEnabled:false,connOk:false}),'','without a board the connection is the reason, not GPS');
 }
 {
  // What ARAEA-I may send: tests over the radio, but no forced ignition there and nothing that fires or changes the board once it is committed.
  const idle={simEnabled:false,single:true,radio:false,lockoutLatched:false,missionStandbyUiActive:false,localTplusActive:false,sequenceActive:false,virtualMissionActive:false,currentSt:0,air:false,flightRecord:{landed:false}};
  const k=vm.createContext({...idle,hasRocketLeftPad:()=>k.air,isSingleStageMission:()=>k.single,isFlashLinkGroundUi:()=>k.radio,isFlashLinkGroundModeSelected:()=>false,isFirmwareSequenceRunningState:st=>st===1||st===2});
  vm.runInContext(['isVehicleCommitted','getCommandRefusal'].map(n=>sourceFunction('flash7-command.js',n)).join(''),k);
  const why=(path,set={})=>{Object.assign(k,idle,set);return k.getCommandRefusal(path);};
  const tests=['/pyro_test?ch=2&ms=500&node=1','/countdown_start','/precount?uw=0&cd=10000','/mission_force_timed','/mission_standby'];
  for(const path of tests)for(const radio of [false,true])assert.equal(why(path,{radio}),'',path);
  for(const path of ['/gyro_zero','/baro_reference','/mission_profile','/storage/spi_flash/init','/storage/spi_flash/read','/servo?ch=1&deg=90','/reset','/identity/reset?confirm=RESET','/set?op_mode=daq&flash_link_role=avionics'])assert.equal(why(path),'',path+' on the ground');
  for(const path of ['/ignite','/force_ignite'])assert.deepEqual([why(path),why(path,{radio:true}),why(path,{radio:true,single:false}),why(path,{radio:true,simEnabled:true})],['','ignite','','']);
  for(const busy of [{missionStandbyUiActive:true},{localTplusActive:true},{sequenceActive:true},{virtualMissionActive:true},{currentSt:2},{air:true}])for(const radio of [false,true]){
   const set={...busy,radio};
   assert.equal(why('/pyro_test?ch=3&ms=500',set),'pyro');assert.equal(why('/servo?ch=1&deg=90&node=1',set),'servo');assert.equal(why('/firmware/begin?size=1',set),'update');
   for(const path of ['/set?ign_ms=1000','/set?cd_ms=10000','/set?daq_seq_pyro=1','/set?mission_launch_grace_ms=1&mission_link_loss_ms=2','/gyro_zero?roll=0&pitch=0&yaw=0&node=1','/baro_reference?sea_level_hpa=1013.25','/mission_profile'])assert.equal(why(path,set),'settings',path);
   assert.equal(why('/storage/spi_flash/init?node=1',set),'storage');
   assert.equal(why('/storage/spi_flash/read',set),'download');assert.deepEqual([why('/storage/spi_flash/read',{...set,single:false}),why('/storage/spi_flash/read',{...set,simEnabled:true})],['','']);
   const down={...set,air:true,flightRecord:{landed:true}};assert.equal(why('/storage/spi_flash/read',down),'','the record can be read after the landing, also with an open sequence');
   assert.equal(why('/reset',down),set.air?'':'reboot');
   for(const path of ['/storage/spi_flash/status','/storage/spi_flash/list','/storage/spi_flash/remote/list?node=1'])assert.equal(why(path,set),'',path+' holds nothing back');
   for(const path of ['/reset','/reset?node=1','RESET','/identity/reset?confirm=RESET'])assert.equal(why(path,set),'reboot',path);
   for(const path of ['/set?op_mode=daq&flash_link_role=avionics','/set?flash_link_role=ground&flash_link_node_id=1','/set?flash_link_data_mode=long_range','/flash_link/bind','/flash_link/unbind'])assert.equal(why(path,set),'settings',path+' restarts the board');
   assert.equal(why('/reset?node=1',{...set,lockoutLatched:true}),'','only a restart frees a locked board');
   assert.equal(why('/reset',{...set,single:false}),'');assert.equal(why('/loadcell_reset',set),'');
   for(const path of ['/abort','/sequence_end','/set?safe=1','/set?safe=1&arm_lock=1&inspection=0','/set?arm_lock=1','/set?stream=1','/set?storage_logging=1','/settings','/buzzer'])assert.equal(why(path,set),'',path+' always goes out');
   assert.equal(why('/pyro_test?ch=1&ms=500',{...set,single:false}),'','two-stage missions keep their own rules');
  }
 }
 {
  // A refresh is stopped only while there is something to lose, and never without a visible reason.
  const idle={connOk:false,serialConnected:false,wsConnected:false,simEnabled:false,logData:[],currentSt:0,sequenceActive:false,missionStandbyUiActive:false,virtualMissionActive:false,localTplusActive:false,welcome:false,uiSettings:{refreshGuard:true}};
  const g=vm.createContext({...idle,isFirmwareSequenceRunningState:st=>st===1||st===2,isWelcomeStartVisible:()=>g.welcome,t:key=>key,shown:0,showToast(){g.shown++;}});
  vm.runInContext(['shouldWarnBeforeClose','blockUiRefreshShortcut','handleBeforeUnload'].map(n=>sourceFunction('flash7-report.js',n)).join(''),g);
  const press=(set,key,mods={metaKey:true})=>{Object.assign(g,idle,set,{shown:0});let stopped=false;g.blockUiRefreshShortcut({key,...mods,preventDefault(){stopped=true;},stopPropagation(){}});return [stopped,g.shown];};
  const asks=set=>{Object.assign(g,idle,set);let asked=false;g.handleBeforeUnload({preventDefault(){asked=true;}});return asked;};
  assert.deepEqual(press({},'r'),[false,0],'nothing to lose');assert.equal(asks({}),false);
  for(const busy of [{connOk:true},{serialConnected:true},{wsConnected:true},{simEnabled:true},{logData:[{}]},{currentSt:1},{sequenceActive:true},{missionStandbyUiActive:true},{virtualMissionActive:true},{localTplusActive:true}]){
   for(const key of ['r','R','ㄱ','ㄲ'])assert.deepEqual(press(busy,key),[true,1],JSON.stringify(busy)+key);
   assert.deepEqual(press(busy,'F5',{}),[true,1]);assert.equal(asks(busy),true,JSON.stringify(busy));
   assert.equal(asks({...busy,uiSettings:{refreshGuard:false}}),false);assert.deepEqual(press({...busy,uiSettings:{refreshGuard:false}},'r'),[false,0]);
  }
  assert.deepEqual(press({connOk:true},'ㄱ',{}),[false,0],'typing the letter is no refresh');assert.deepEqual(press({connOk:true},'p'),[false,0]);
  assert.deepEqual(press({connOk:true,welcome:true},'r'),[false,0],'the start screen hides notices, so the browser asks');
 }
 {
  // The forced mission is announced for the times the board really uses.
  const c=vm.createContext({uiSettings:{missionStage1SeparationBackupMs:2500,missionStage1EjectionDelayMs:1000}});
  vm.runInContext(sourceFunction('flash7-views.js','getForcedMissionTimes')+sourceFunction('flash7-views.js','formatForcedMissionSeconds'),c);
  const times=()=>{const {ch1Ms,ch2Ms}=c.getForcedMissionTimes();return [ch1Ms,ch2Ms].map(c.formatForcedMissionSeconds).join();};
  assert.equal(times(),'2.5초,3.5초');c.uiSettings={missionStage1SeparationBackupMs:3000,missionStage1EjectionDelayMs:250};assert.equal(times(),'3초,3.25초');
  const run=sourceFunction('flash7-views.js','renderVirtualMissionUi')+sourceFunction('flash7-views.js','confirmForcedTimedMission');
  assert.ok(!/[23]초 후|2초와 3초|T\+[23]\.0/.test(run),'no fixed times in the notices or the log');
 }
 {
  // Readings of a simulation or a recording do not stay for a board that sends none.
  const c=vm.createContext({lastBatteryPct:97,lastBatteryV:4.18,lastChipTempC:31.6,lastPerfLoadPct:20,chipPerfUiLastUpdateMs:5});
  vm.runInContext(sourceFunction('flash7-telemetry.js','clearPerformanceReadings')+sourceFunction('flash7-telemetry.js','clearBoardReadings')+'clearBoardReadings();',c);
  assert.deepEqual([c.lastBatteryPct,c.lastBatteryV,c.lastChipTempC,c.lastPerfLoadPct,c.chipPerfUiLastUpdateMs],[null,null,null,null,0]);
  assert.match(sourceFunction('flash7-shell.js','setSimEnabled'),/if\(wasEnabled\)\{\s*clearSequenceWaiting\(\);[^}]*clearBoardReadings\(\);/);
  assert.match(read('flash7-charts-replay.js'),/activeDataSource = next;[^}]*clearBoardReadings\(\);/);
 }
 {
  // Mission editor: a group stays together, whatever it is dropped on, and a stored waiting time is not lost.
  const c=vm.createContext({missionBlocksState:null,missionDragItem:null,el:{},rendered:0,renderMissionBlocksEditor:list=>{c.missionBlocksState=list;c.rendered++;},
   normalizeMissionBlocks:list=>list.map(block=>({...block})),normalizeMissionLevel:level=>Math.max(0,Math.min(6,Math.round(Number(level)||0))),toFiniteNumber:(value,fallback)=>Number.isFinite(Number(value))?Number(value):fallback});
  vm.runInContext(['moveMissionDroppedBlock','missionSubtreeEndIndex','missionMoveSubtreeToIndex','missionDraggedPaletteKind','missionDraggedIndex'].map(name=>sourceFunction('flash7-mission.js',name)).join(''),c);
  const blocks=()=>[['when',0],['pyro',1],['servo',1],['alarm',0]].map(([name,level])=>({name,level})),show=list=>list.map(block=>block.name+block.level).join();
  const drop=(from,target,level,over)=>{c.missionBlocksState=blocks();c.moveMissionDroppedBlock(blocks(),from,target,level,over);return show(c.missionBlocksState);};
  const same=show(blocks());
  for(const [target,level,over] of [[0,0,0],[1,1,0],[1,1,1],[2,1,1],[3,1,2]])assert.equal(drop(0,target,level,over),same,'dropped on row '+over+' of its own group');
  assert.equal(drop(0,4,0,3),'alarm0,when0,pyro1,servo1','moved below another block as a whole');assert.equal(drop(3,1,1,0),'when0,alarm1,pyro1,servo1');
  assert.equal(drop(1,4,0,null),'when0,servo1,alarm0,pyro0','to the free space below');
  c.missionDragItem={paletteKind:'act_pyro'};assert.deepEqual([c.missionDraggedPaletteKind(),c.missionDraggedIndex()],['act_pyro',null]);c.missionDragItem={index:0};assert.deepEqual([c.missionDraggedPaletteKind(),c.missionDraggedIndex()],['',0]);
  const source=read('flash7-mission.js')+read('flash7-bootstrap.js');assert.ok(!/dataTransfer\.getData\(/.test(source),'the browser hides the drag data until the drop');
  assert.match(sourceFunction('flash7-mission.js','readMissionBlockFromRow'),/delayMs: valueOf\("delayMs"\)/);
 }
 {
  // Settings that the board refused or did not get go back to the value before.
  const make=(reply,connected=true)=>{const notices=[],c=vm.createContext({uiSettings:{daqSequencePyroChannel:1,a:5,b:7},el:{daqSequencePyroSelect:{value:'2'},inA:{value:''},inB:{value:'9'}},MISSION_BOARD_SETTINGS:[{key:'a',input:'inA',wire:'wa',min:0,max:10,fallback:1},{key:'b',input:'inB',wire:'wb',min:0,max:10,fallback:1}],
    normalizePyroChannel:(value,fallback)=>Number(value)||fallback,refuseCommand:()=>false,saveSettings(){},applySettingsToUI(){},acknowledgeWelcomeMissionLocalSave:()=>false,isVerifiedBoardTransportConnected:()=>connected,
    syncDaqSequencePyroChannelToBoard:async()=>reply,sendCommand:async command=>{notices.push(command.http);return reply;},showToast:text=>notices.push(text.split('\n')[0]),addLogLine(){},reportBoardSettingNotSaved:()=>notices.push('not saved'),clampToRange:(range,value)=>Math.max(range.min,Math.min(range.max,value))});
   vm.runInContext(sourceFunction('flash7-core.js','firstFiniteNumber')+sourceFunction('flash7-bootstrap.js','applyDaqSequencePyroChannel')+sourceFunction('flash7-bootstrap.js','applyMissionTimingSettings'),c);return {c,notices};};
  for(const [reply,connected,channel,said] of [[{ok:true},true,2,'점화 채널을 바꿨습니다'],[{ok:false,refused:true},true,1,undefined],[{ok:false,refused:false},true,1,'not saved'],[null,false,2,'점화 채널을 바꿨습니다']]){
   const {c,notices}=make(reply,connected);await c.applyDaqSequencePyroChannel();assert.deepEqual([c.uiSettings.daqSequencePyroChannel,notices[0]],[channel,said]);
  }
  for(const [ok,a,b,said] of [[true,5,9,'미션 설정을 보드에 저장했습니다'],[false,5,7,'not saved']]){
   const {c,notices}=make({ok});await c.applyMissionTimingSettings();assert.deepEqual([c.uiSettings.a,c.uiSettings.b,...notices],[a,b,'/set?wa=5&wb=9',said],'an empty field keeps its value');
  }
 }
 {
  // Firmware window: a file that the operator picks wins over the bundled one that is still loading.
  const source=read('flash7-firmware-update.js');let release;const waiting=new Promise(done=>{release=done;});
  const c=vm.createContext({firmwareUpdateBundledLoadPromise:null,firmwareUpdateBundledLoading:false,firmwareUpdateValidationError:'',firmwareUpdateFile:null,picked:[],FIRMWARE_UPDATE_BUNDLED_MANIFEST:'m',FIRMWARE_UPDATE_BUNDLED_BIN:'b',
   firmwareBundleUrl:path=>path,updateFirmwareUpdateUi(){},File:class{constructor(parts,name){this.name=name;}},selectFirmwareUpdateFile:async file=>{c.picked.push(file.name);},fetch:async()=>{await waiting;return {ok:true,json:async()=>({file:'bundled.bin'}),blob:async()=>({})};}});
  vm.runInContext(sourceFunction('flash7-firmware-update.js','loadBundledFirmwareUpdateFile'),c);
  const loading=c.loadBundledFirmwareUpdateFile();c.firmwareUpdateFile={name:'mine.bin'};release();await loading;assert.deepEqual([...c.picked],[]);assert.equal(c.firmwareUpdateFile.name,'mine.bin');
  c.firmwareUpdateFile=null;await c.loadBundledFirmwareUpdateFile();assert.deepEqual([...c.picked],['bundled.bin']);
  // The radio transfer: single lost answers are bridged, a dead link and a transfer without progress end it.
  const watch=async answers=>{let now=0,aborted=0;const w=vm.createContext({performance:{now:()=>now},setTimeout:run=>{now+=120;run();},FIRMWARE_UPDATE_REMOTE_MAX_MISSED:5,FIRMWARE_UPDATE_REMOTE_IDLE_MS:90000,updateFirmwareProgress(){},Error});
   vm.runInContext(sourceFunction('flash7-firmware-update.js','watchRemoteFirmwareTransfer'),w);let i=0;
   const result=await w.watchRemoteFirmwareTransfer(1000,async()=>{const answer=answers(i++);if(!answer)throw new Error('LOST');return answer;},async()=>{aborted++;}).then(()=>'done',error=>error.message);return [result,aborted,now];};
  assert.equal((await watch(i=>i%5===4||i%5===0?null:{status:i<40?2:4,active:1,written:i*20}))[0],'done');
  assert.deepEqual((await watch(i=>i<3?{status:2,active:1,written:i}:null)).slice(0,2),['LOST',0]);assert.deepEqual((await watch(()=>({status:5,error:'INVALID_IMAGE'})))[0],'INVALID_IMAGE');
  const idle=await watch(()=>({status:2,active:1,written:10}));assert.deepEqual(idle.slice(0,2),['TRANSFER_TIMEOUT',1]);assert.ok(idle[2]>=90000 && idle[2]<91000);
  assert.ok((await watch(i=>({status:i<1500?2:4,active:1,written:i})))[2]>170000,'a slow transfer that advances is not cut off');
  // A board that answers but takes no more data: the window must not stay busy for ever.
  const stuck=vm.createContext({Uint8Array,encodeURIComponent,isFinite,performance:{now:()=>0},FIRMWARE_UPDATE_SERIAL_CONFIRM_BYTES:512,FIRMWARE_UPDATE_SERIAL_CHUNK_BYTES:128,FIRMWARE_UPDATE_SERIAL_CONFIRM_RETRIES:3,FIRMWARE_UPDATE_MAX_STALLS:5,groups:0,taken:0,
   requestSerialCommandAck:async()=>({ok:true}),createSerialAckWaiter:()=>({promise:new Promise(()=>{})}),cancelSerialAckWaiter(){},writeFirmwareSerialChunk:async()=>{},updateFirmwareProgress(){},
   requestFirmwareSerialStatus:async()=>{stuck.groups++;if(stuck.groups===1)stuck.taken=512;if(stuck.groups>100)throw new Error('endless');return {reply:{kind:'ok'},status:{active:1,written:stuck.taken,total:4096}};}});
  vm.runInContext(sourceFunction('flash7-firmware-update.js','uploadFirmwareOverSerial'),stuck);
  await assert.rejects(()=>stuck.uploadFirmwareOverSerial(new ArrayBuffer(4096),'h'),/SERIAL_TRANSFER_TIMEOUT/);assert.equal(stuck.groups,6);
 }
 {
  // Pieces shared by several calculations: first usable number, attitude step, launch direction.
  const c=vm.createContext({DEG_TO_RAD:Math.PI/180});
  vm.runInContext(sourceFunction('flash7-core.js','firstFiniteNumber')+sourceFunction('flash7-report.js','stepReportAttitude')+sourceFunction('flash7-report.js','sumReportLaunchUp'),c);
  assert.deepEqual([[null,'',' ','x','12.5',3],[0,5]].map(c.firstFiniteNumber),[12.5,0]);assert.ok(Number.isNaN(c.firstFiniteNumber([undefined,NaN])));
  let quat=[1,0,0,0];for(let i=0;i<1000;i++)quat=c.stepReportAttitude(quat,{gx:90,gy:NaN,gz:0},.001);
  assert.ok(Math.abs(quat[0]-Math.SQRT1_2)<1e-3 && Math.abs(quat[1]-Math.SQRT1_2)<1e-3,'90 degrees about x in one second');assert.ok(Math.abs(Math.hypot(...quat)-1)<1e-12);
  const force=(elapsedSec,g)=>({elapsedSec,ax:0,ay:g,az:0}),up=points=>JSON.stringify(c.sumReportLaunchUp(points,1.2,25));
  assert.equal(up([force(5,1),force(5.1,6),force(5.2,40),force(5.3,6)]),'[0,1,0]','only samples in range and in the first quarter second');assert.equal(up([force(0,1)]),'null');
 }
 console.log('FLASH7 shared helpers: PASS (panel home, chosen buttons, one change per click or key, serial reply rules and limits, pyro channels and refusals, launch conditions, forced mission, commands kept back, refresh guard, report lines)');
})().catch(error=>{console.error(error);process.exitCode=1;});
