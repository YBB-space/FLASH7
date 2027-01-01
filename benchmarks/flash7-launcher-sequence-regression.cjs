/* The launcher stops by itself without any drawing, and ending a simulation leaves no sequence running. */
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const read=file=>fs.readFileSync(path.join(__dirname,'../scripts',file),'utf8');
function sourceFunction(file,name){
 const match=read(file).match(new RegExp('^    (?:async )?function '+name+'\\([\\s\\S]*?^    \\}\\n','m'));
 assert.ok(match,name+' exists');return match[0];
}
// Every name the test does not define is a harmless function that records its call.
function sandbox(values){
 const calls=[],store=Object.assign({Math,Number,Object,isFinite,Date:{now:()=>store.nowMs},nowMs:1000,calls},values);
 return new Proxy(store,{has:()=>true,get:(target,name)=>{
  if(typeof name==='symbol')return undefined;
  if(!(name in target))target[name]=(...args)=>{calls.push([name,...args]);};
  return target[name];
 }});
}
const run=(box,code)=>new Function('box','with(box){'+code+'}')(box);

const launcher=['stopLauncherHold','stopLauncherAuto','updateLauncherAutoTilt'].map(name=>sourceFunction('flash7-hardware.js',name)).join('');
function tilt({pitch,rate,steps,active=true,gapMs=100}){
 const sent=[],box=sandbox({launcherAutoActive:active,launcherPitchEst:null,launcherPitchEstMs:0,launcherUpHold:7,launcherDownHold:null,LAUNCHER_AUTO_STOP_DEG:115,
  stageTelemetryModeActive:true,cameraHudActiveStageId:1,liveGyroLastRateY:rate,launcherOverlayEl:null,sendCommand:command=>sent.push(command.ser),
  clampLocal:(v,min,max)=>Math.max(min,Math.min(max,v)),getGyroDisplayPitchDeg:()=>pitch,applyFirmwareGyroAttitudeEstimate:()=>true,
  stageTelemetryStore:{1:{attitudeRevision:0,gyroAppliedRevision:-1}},getActiveGyroTelemetryData:()=>({gy:rate})});
 // The drawing call is only a stub here, as in a hidden tab or without WebGL.
 run(box,launcher+sourceFunction('flash7-shell.js','applyActiveStageGyroAttitude')+
  'for(let i=0;i<'+steps+';i++){nowMs+='+gapMs+';stageTelemetryStore[1].attitudeRevision++;applyActiveStageGyroAttitude(nowMs);}');
 return {sent,active:box.launcherAutoActive,hold:box.launcherUpHold,est:box.launcherPitchEst};
}
assert.deepEqual(tilt({pitch:0,rate:30,steps:50}),{sent:['LAUNCHER STOP'],active:false,hold:null,est:null},'stops once at the limit');
assert.deepEqual(tilt({pitch:0,rate:-30,steps:50}).sent,['LAUNCHER STOP'],'stops in the other direction too');
const moving=tilt({pitch:0,rate:30,steps:30});
assert.equal(moving.active,true,'keeps moving below the limit');assert.equal(moving.hold,7);assert.ok(Math.abs(moving.est-87)<1e-9);
assert.deepEqual(tilt({pitch:0,rate:90,steps:50,active:false}).sent,[],'manual moves are not affected');
// The angle follows real time at any delivery rate: live link, Wi-Fi polling, hidden tab.
for(const gapMs of [10,100,500,1000]){
 const steps=3000/gapMs;
 const before=tilt({pitch:0,rate:30,steps:steps+1,gapMs});
 assert.ok(Math.abs(before.est-90)<1e-6,'30 deg/s for 3 s is 90 deg with a sample every '+gapMs+' ms');
 assert.equal(before.active,true);
 assert.deepEqual(tilt({pitch:0,rate:30,steps:Math.ceil(3834/gapMs)+1,gapMs}).sent,['LAUNCHER STOP'],'stops at the first sample past 115 deg, every '+gapMs+' ms');
}
// A held button stops moving the launcher as soon as it is not allowed any more.
{
 const sent=[],box=sandbox({launcherUpHold:7,launcherDownHold:null,lockoutLatched:false,allowed:true,canOperateLauncher:()=>box.allowed,sendCommand:command=>sent.push(command.ser)});
 const step=()=>run(box,sourceFunction('flash7-hardware.js','launcherStep')+sourceFunction('flash7-hardware.js','stopLauncherHold')+"launcherStep('up');");
 step();box.allowed=false;step();step();
 assert.deepEqual(sent,['LAUNCHER UP','LAUNCHER STOP'],'one stop, and no more steps');assert.equal(box.launcherUpHold,null);
}
// The pyro test fires after three seconds of holding. Leaving the window ends the hold, and only one question is open.
{
 const listeners=()=>{const on={};return {on,addEventListener:(type,run)=>(on[type]||=new Set()).add(run),removeEventListener:(type,run)=>on[type]?.delete(run),fire:(type,event={})=>[...(on[type]||[])].forEach(run=>run({preventDefault(){},...event}))};};
 const button=()=>({...listeners(),style:{setProperty(){}},classList:{add(){},remove(){}},setPointerCapture(){}});
 const make=()=>{
  let tick=null;const ok=button(),cancel=listeners(),win=listeners(),doc=listeners();
  const box=sandbox({Date:{now:()=>box.nowMs},Set,Promise,isFinite,window:win,document:doc,setInterval:run=>{tick=run;return 1;},clearInterval:()=>{tick=null;},
   missionStageName:()=>'ROCKET',pyroChannelLabel:ch=>'CH'+ch,pendingPyroConfirm:null,
   el:{pyroControlOverlay:{...listeners(),classList:{contains:()=>false}},pyroControlDialog:{classList:{add(){},remove(){}}},pyroControlClose:listeners(),pyroControlConfirmTitle:{},pyroControlConfirmDesc:{},pyroControlConfirmOk:ok,pyroControlConfirmCancel:cancel}});
  const code=sourceFunction('flash7-hardware.js','cancelPyroConfirm')+sourceFunction('flash7-bootstrap.js','bindThreeSecondPyroHold')+sourceFunction('flash7-bootstrap.js','askHardwarePyroConfirm');
  return {box,ok,win,doc,wait:ms=>{box.nowMs+=ms;tick?.();},ask:ch=>run(box,code+'return askHardwarePyroConfirm('+ch+',500,1);'),cancelAll:()=>run(box,code+'cancelPyroConfirm();')};
 };
 (async()=>{
  const held=make(),answer=held.ask(1);held.ok.fire('keydown',{key:'Enter'});held.wait(2000);held.wait(1000);assert.equal(await answer,true,'fires after three seconds');
  for(const leave of [page=>page.win.fire('blur'),page=>page.doc.fire('visibilitychange'),page=>page.ok.fire('keyup',{key:'Enter'})]){
   const page=make(),fired=[];page.ask(1).then(ok=>fired.push(ok));page.ok.fire('keydown',{key:'Enter'});page.wait(2000);leave(page);page.wait(2000);await null;await null;
   assert.deepEqual(fired,[],'an interrupted hold does not fire');page.cancelAll();await null;await null;assert.deepEqual(fired,[false]);
   assert.equal([...Object.values(page.win.on),...Object.values(page.doc.on),...Object.values(page.ok.on)].reduce((sum,set)=>sum+set.size,0),0,'nothing stays bound');
  }
  const two=make(),first=two.ask(1),second=two.ask(2);assert.equal(await first,false,'a new question ends the one before');
  two.ok.fire('pointerdown',{pointerId:1});two.wait(3000);assert.equal(await second,true);
 })().catch(error=>{console.error(error);process.exitCode=1;});
 const clamp={PYRO_TEST_MS_RANGE:{min:10,max:30000},uiSettings:{ignDurationMs:1200},clampToRange:(range,value)=>Math.max(range.min,Math.min(range.max,Math.round(value)))};
 const c=vm.createContext(clamp);vm.runInContext(sourceFunction('flash7-core.js','firstFiniteNumber')+sourceFunction('flash7-hardware.js','readPyroTestMs'),c);
 assert.deepEqual([c.readPyroTestMs(''),c.readPyroTestMs(undefined,'',700),c.readPyroTestMs('5'),c.readPyroTestMs('90000')],[1200,700,10,30000],'an empty field is the stored ignition time, not zero');
}
const incoming=sourceFunction('flash7-telemetry.js','processIncomingSample');
assert.match(incoming,/scheduleLiveGyroRender\(gy\);\s*updateLauncherAutoTilt\(\);/,'every received sample checks the launcher angle');
assert.doesNotMatch(sourceFunction('flash7-core.js','updateLauncherPitchAngle'),/stopLauncher|launcherAutoActive\s*=[^=]/,'showing the angle never controls the launcher');

const reset=[['flash7-telemetry.js','resetSequenceState'],['flash7-interactions.js','clearSequenceWaiting'],['flash7-charts-replay.js','showSequenceIdle'],
 ['flash7-shell.js','resetSimState'],['flash7-shell.js','showSimulationEnded'],['flash7-shell.js','setSimEnabled']].map(item=>sourceFunction(...item)).join('');
for(const st of [1,2,3]){
 const box=sandbox({simEnabled:true,currentSt:st,sequenceActive:true,localTplusActive:true,localTplusStartMs:5,tplusUiActive:true,userWaitingLocal:true,missionStandbyUiActive:true,
  lockoutLatched:false,lockoutRelayMask:0,cameraSimSourceActive:false,latestTelemetry:{ic:1},lastStatusCode:st,uiSettings:{},el:{countdown:{textContent:'T+'},countdownMobile:null},
  simState:{},createSimState:()=>({}),setStatusFromState:()=>0,document:{documentElement:{classList:{toggle(){}}}}});
 run(box,reset+'setSimEnabled(false,{silent:true});');
 assert.deepEqual([box.currentSt,box.sequenceActive,box.localTplusActive,box.localTplusStartMs,box.tplusUiActive,box.userWaitingLocal,box.missionStandbyUiActive,box.lastStatusCode],
  [0,false,false,null,false,false,false,0],'nothing stays active from state '+st);
 assert.equal(box.el.countdown.textContent,'T- --:--:--');
 assert.deepEqual(box.calls.filter(call=>call[0]==='syncSequenceInteractionState'),[['syncSequenceInteractionState',0]]);
}
{
 const box=sandbox({simEnabled:false,currentSt:0,userWaitingLocal:true,missionStandbyUiActive:true,lastStatusCode:3,lockoutLatched:false,cameraSimSourceActive:false,uiSettings:{},el:{},
  simState:{},createSimState:()=>({}),document:{documentElement:{classList:{toggle(){}}}}});
 run(box,reset+'setSimEnabled(false,{silent:true});');
 assert.equal(box.lastStatusCode,3,'turning off a simulation that was not running keeps the board status');
 assert.equal(box.userWaitingLocal,true);assert.equal(box.calls.some(call=>call[0]==='setStatusFromState'),false);
}
// Shared connection and sequence state keeps one place that changes it.
for(const [name,owner] of [['connOk','transport'],['wsConnected','transport'],['wsRetryTimer','transport'],['failStreak','transport'],['reportExportedOnce','report']]){
 for(const file of fs.readdirSync(path.join(__dirname,'../scripts')).filter(file=>/^flash7-.*\.js$/.test(file)&&file!=='flash7-'+owner+'.js')){
  assert.doesNotMatch(read(file),new RegExp('^(?!\\s*let ).*(?<![\\w$.])'+name+'\\s*(?:=(?!=)|\\+\\+)','m'),name+' is changed only in '+owner+', not in '+file);
 }
}
console.log('FLASH7 launcher and sequence state: PASS (stops without drawing, simulation leaves nothing running, one owner per connection state)');
