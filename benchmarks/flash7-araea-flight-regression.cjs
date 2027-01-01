const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const context=vm.createContext({ARAEA_PYRO:{ignition:1,drogue:2,main:3}});
vm.runInContext(fs.readFileSync(path.join(__dirname,'../scripts/ui/shared/araea-flight-sim.js'),'utf8'),context);
// Like the simulator, every step is given the time at its end.
const simulate=dt=>vm.runInContext(`(()=>{
 const control=createAraeaFlightController();let h=0,v=0,peak=0,maximum=0,apogeeAt=0,previous=0;
 for(let t=${dt};t<80;t+=${dt}){
   const acceleration=stepAraeaFlightController(control,h,v,t,${dt},v<0);
   if(t<ARAEA_FLIGHT_SIM.burnSec+1 && control.deployment!==0)throw Error('deployment during boost or COASTING');
   if(Math.abs(control.deployment-previous)>ARAEA_FLIGHT_SIM.deploymentRate*${dt}+1e-9)throw Error('servo rate limit');
   previous=control.deployment;maximum=Math.max(maximum,control.deployment);
   v+=acceleration*${dt};h+=v*${dt};peak=Math.max(peak,h);
   if(v<=0&&t>4.26&&!apogeeAt)apogeeAt=t;
   if(apogeeAt&&t>apogeeAt+1.2)return {peak,maximum,stowed:control.deployment===0,apogeeAt};
 }
 throw Error('missing apogee');
})()`,context);
for(const dt of [.005,.02,.06]){
 const flight=simulate(dt);
 assert.ok(Math.abs(flight.peak-3048)<3,'closed-loop apogee stays near 10,000 ft at '+dt+' seconds');
 assert.ok(flight.maximum>.25&&flight.maximum<.9,'brakes modulate rather than toggling fully open');
 assert.ok(flight.stowed,'brakes retract for recovery');
}
// The ascent of PDR p.42 (brake shut) and the ratio of p.124 (brake fully open): 3,236 m x 2,662.49 / 3,322.62.
const ascent=(open,dt)=>vm.runInContext(`(()=>{
 const control=createAraeaFlightController();let h=0,v=0,maxV=0,maxA=0,rail=0,cutoff=0;
 for(let t=${dt};t<80;t+=${dt}){
   let a=stepAraeaFlightController(control,h,v,t,${dt},true);
   if(${open}&&t-${dt}/2>ARAEA_FLIGHT_SIM.burnSec)a=-ARAEA_FLIGHT_SIM.gravity-araeaDragAcceleration(h,v,Math.min(1,(t-ARAEA_FLIGHT_SIM.burnSec)*ARAEA_FLIGHT_SIM.deploymentRate));
   if(a>0)cutoff=t;
   const from=[h,v];v+=a*${dt};h+=v*${dt};maxV=Math.max(maxV,v);maxA=Math.max(maxA,a);
   if(!rail&&h>=4.43)rail=from[1]+(v-from[1])*(4.43-from[0])/(h-from[0]);
   if(t>5&&v<=0)return {apogee:h,maxV,maxA,rail,cutoff};
 }
})()`,context);
const close=(value,expected,tolerance,what)=>assert.ok(Math.abs(value-expected)<=tolerance,`${what}: ${value} instead of ${expected}`);
for(const dt of [.007,.01,.02]){
 const pdr=ascent(false,dt);
 close(pdr.apogee,3236,5,'apogee with the brake shut');close(pdr.maxV,308,1,'top speed');close(pdr.maxA,98.4,.5,'top acceleration');
 close(pdr.rail,28.49,.5,'speed after 4.43 m of rail');close(pdr.cutoff,4.26,.021,'burn time');
 close(ascent(true,dt).apogee,2593,8,'apogee with the brake fully open');
}
// Flight states of PDR p.93, from the state of the simulator.
const step=state=>{context.state=Object.assign({st:0,flightStartMs:null,landed:false,apogeeMs:null,drogueDeployed:false,mainDeployed:false,araeaFlight:{mode:'BOOST'}},state);return vm.runInContext('getAraeaSimulationStep(state,100000)',context);};
const label=name=>{context.name=name;return vm.runInContext('getAraeaStepLabel(name)',context);};
const airborne={st:2,flightStartMs:50000,araeaFlight:{mode:'APOGEE_CONTROL'}},falling={...airborne,apogeeMs:75000,araeaFlight:{mode:'RECOVERY'}};
for(const [state,expected,text] of [
 [{},'standby','PRE FLIGHT'],[{st:1},'count','COUNTDOWN'],[{st:2,flightStartMs:97000},'powered','POWERED FLIGHT'],
 [{flightStartMs:95000,araeaFlight:{mode:'COASTING'}},'coasting','COASTING'],[airborne,'braking','BRAKING'],[falling,'apogee','APOGEE'],
 [{...falling,drogueDeployed:true,drogueDeployedMs:98500},'drogue-ejection','DROGUE EJECTION'],[{...falling,drogueDeployed:true,drogueDeployedMs:98000},'drogue-descent','DROGUE DESCENT'],
 [{...falling,drogueDeployed:true,drogueDeployedMs:76000,mainDeployed:true,mainDeployedMs:99000},'main-ejection','MAIN EJECTION'],
 [{...falling,drogueDeployed:true,drogueDeployedMs:76000,mainDeployed:true,mainDeployedMs:90000},'main-descent','MAIN DESCENT'],
 [{...falling,drogueDeployed:true,drogueDeployedMs:76000,mainDeployed:true,mainDeployedMs:90000,landed:true},'landed','LANDED']
]){assert.equal(step(state),expected);assert.equal(label(expected),text);}
// Each ejection output is on for one second: 2 is CH2 (Drogue), 4 is CH3 (Main).
const outputs=state=>{context.state=Object.assign({drogueDeployed:false,drogueDeployedMs:null,mainDeployed:false,mainDeployedMs:null},state);return vm.runInContext('getAraeaSimulationOutputs(state,100000)',context);};
const drogue=ms=>({drogueDeployed:true,drogueDeployedMs:ms}),main=ms=>({...drogue(70000),mainDeployed:true,mainDeployedMs:ms});
assert.deepEqual([{},drogue(100000),drogue(99001),drogue(99000),main(99500),main(99000)].map(outputs),[0,2,2,0,4,0]);
// Exercise the actual legacy entry functions, so an old button cannot bypass
// the selected one-stage simulation and start the two-stage mission UI.
function sourceFunction(file,name){
 const source=fs.readFileSync(path.join(__dirname,'../scripts/',file),'utf8');
 const start=source.search(new RegExp('^    (?:async )?function '+name+'\\(', 'm'));
 assert.ok(start>=0,name+' exists');
 const tail=source.slice(start),next=tail.slice(1).search(/^    (?:async )?function /m);
 return next<0?tail:tail.slice(0,next+1);
}
const routes=[
 ['flash7-shell.js','startCameraStageSeparationCountdown'],
 ['flash7-interactions.js','showConfirm'],
 ['flash7-views.js','startMissionStandbyFromUi'],
 ['flash7-views.js','showMissionForceConfirm'],
 ['flash7-views.js','confirmForcedTimedMission']
];
(async()=>{
 for(const [file,name] of routes){
  const route=vm.createContext({isAraeaFlightSimulation:()=>true,startAraeaFlightSimulation:()=>{route.started++;return true;},hideMissionForceConfirm:()=>{},started:0});
  await vm.runInContext(sourceFunction(file,name)+';'+name+'()',route);
  assert.equal(route.started,1,name+' routes directly to ARAEA without legacy preflight or timed-separation dialogs');
 }
 // Reproduce a previous dual-stage connection before either simulator source.
 for(const src of ['SIM','SIMULATION']){
  const stages=vm.createContext({simEnabled:true,stageTelemetryModeActive:true,cameraHudActiveStageId:2,cameraHudStageSwitchLatched:true,flashLinkUiStage2Mode:true,uiSettings:{flashLinkNodeId:2},records:[],renders:0,
   setAutomaticActiveStage:id=>{stages.cameraHudActiveStageId=id;},
   recordStageTelemetrySample:(id,data,options)=>{stages.records.push({id,data,options});},
   updateStageTelemetryDashboard:()=>{stages.renders++;}
  });
  stages.sample={simulation_profile:'araea_i_10000ft',alt_m:47,stage_node_id:1};
  vm.runInContext(sourceFunction('flash7-shell.js','ingestStageTelemetryBundle')+`;ingestStageTelemetryBundle(sample,'${src}',false,true)`,stages);
  assert.equal(stages.cameraHudActiveStageId,1,'one-stage simulation clears prior stage 2 selection');
  assert.equal(stages.stageTelemetryModeActive,false,'old ground bundle cannot override the simulated HUD');
  assert.equal(stages.cameraHudStageSwitchLatched,false,'old separation latch is cleared');
  assert.equal(stages.records[0].id,1);assert.equal(stages.records[0].data.alt_m,47);
  assert.equal(stages.records[0].options.connected,true);assert.equal(stages.renders,1);
  assert.equal(stages.uiSettings.flashLinkNodeId,2,'simulation must preserve the real board node configuration');
  assert.equal(stages.flashLinkUiStage2Mode,true,'real dual-stage link configuration remains intact');
 }
 const gate=vm.createContext({simEnabled:true,isReplayDataSourceActive:false,isReplayScreenActive:false,devParachuteDrop:false,simState:{st:0,flightStartMs:null},uiSettings:{selectedMission:'araea_i'},getDisplayOperationModeValue:()=> 'flight',normalizeSelectedMission:v=>v||'araea_i'});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../scripts/ui/shared/araea-flight-sim.js'),'utf8'),gate);
 assert.equal(vm.runInContext('isAraeaFlightSimulation()',gate),true);
 for(const flag of ['isReplayDataSourceActive','isReplayScreenActive']){
  gate[flag]=true;assert.equal(vm.runInContext('isAraeaFlightSimulation()',gate),false,'replay keeps its own recorded stage behavior');gate[flag]=false;
 }
 gate.simState={st:2,flightStartMs:1,flightProfile:'pioneer_i'};
 assert.equal(vm.runInContext('isAraeaFlightSimulation()',gate),false,'active flight keeps its latched profile');
 const reset=vm.createContext({cameraStageSeparationCountdownTimer:12,cameraStageSeparationManualRaf:13,cameraStageSeparationManualAt:123,cameraStageSeparationCountdownUntil:124,cameraStageSeparationTriggerAt:125,cameraStageSeparationLatched:true,cameraStageSeparationProgress:.5,cameraStageSeparationFallbackAt:126,cameraStageSeparationAutoRaf:14,gyroGl:null,setCameraStageSeparating:()=>{},clearTimeout:id=>reset.cancelled.push(id),cancelAnimationFrame:id=>reset.cancelled.push(id),cancelled:[]});
 vm.runInContext(sourceFunction('flash7-shell.js','resetCameraStageSeparation')+';resetCameraStageSeparation(false)',reset);
 assert.deepEqual(reset.cancelled,[12,13,14]);
 for(const field of ['cameraStageSeparationManualAt','cameraStageSeparationCountdownUntil','cameraStageSeparationTriggerAt','cameraStageSeparationProgress'])assert.equal(reset[field],0,'old preview cannot survive reset: '+field);
 console.log('FLASH7 ARAEA flight: PASS (PDR ascent, 10,000 ft closed loop, servo limits, PDR flight states, recovery, legacy launch routes, preview cancellation, stale stage-2 isolation, replay isolation)');
})().catch(error=>{console.error(error);process.exitCode=1;});
