const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const read = file=>fs.readFileSync(path.join(__dirname,"..",file),"utf8");
const now = 100000;
const context = vm.createContext({
  Date:{now:()=>now}, stageTelemetryModeActive:true, rxHzWindow:99,uiSettings:{selectedMission:"araea_i",countdownSec:10},
  stageTelemetryStore:{1:{valid:true,updatedAt:now-100,data:{stage_rssi_dbm:-74,stage_rssi_age_ms:50,stage_loss_permille:2,stage_rx_hz:100}},2:{valid:false,updatedAt:0,data:null}},
  flashLinkUiTargetNodeId:1,flashLinkUiHasStatus:false,flashLinkUiRxHz:NaN,flashLinkUiLossPermille:NaN,
  flashLinkUiRssiDbm:NaN,flashLinkUiRssiValid:false,flashLinkStage1Route:"direct",flashLinkStage2Route:"direct",
  dashboardStageLinkChartSamples:{1:[{time:now-31000,rssi:-90,loss:1,hz:80},{time:now-100,rssi:-74,loss:.2,hz:100}],2:[]},
  getActiveGyroTelemetryData:sample=>sample,lockoutLatched:false,gyroAttitudeReady:true,
  simEnabled:false,isReplayDataSourceActive:false,isReplayScreenActive:false,
  el:{}
});
vm.runInContext(read("scripts/ui/shared/link-quality.js"),context);
const views = read("scripts/flash7-views.js");
vm.runInContext(views.slice(views.indexOf("function getDashboardStageLinkSnapshot("),views.indexOf("function syncDashboardStageLinkMetrics(")),context);
vm.runInContext(["readArmDisplay","readPyroDisplay"].map(name=>read("scripts/flash7-shell.js").match(new RegExp("^    function "+name+"\\([\\s\\S]*?^    \\}\\n","m"))[0]).join(""),context);
vm.runInContext(read("scripts/ui/shared/araea-flight-sim.js"),context);
vm.runInContext(read("scripts/ui/shared/flight-record.js"),context);
vm.runInContext(read("scripts/ui/desktop/split-entry.js"),context);
Object.assign(context,{getGyroDisplayRollDeg:value=>value,getGyroDisplayPitchDeg:value=>value,getGyroDisplayYawDeg:value=>value});
const buildLink = vm.runInContext("buildDesktopSplitLinkQuality",context);
const buildQuick = vm.runInContext("buildDesktopSplitQuickData",context);
let packet = buildLink(true);
assert.equal(packet.stages[0].loss,.2,"permille must convert to percent exactly once");
assert.equal(packet.stages[0].rssi,-74);
assert.equal(packet.stages[0].hz,100);
assert.equal(packet.stages[0].samples.length,1,"joining display receives only the recent 30 seconds");
assert.deepEqual(Array.from(packet.stages,stage=>stage.stageId),[1],"companion only sends the displayed stage 1 link");
packet.stages[0].samples[0].rssi = -1;
assert.equal(context.dashboardStageLinkChartSamples[1][1].rssi,-74,"display packets must not mutate host history");
assert.equal(buildLink(false).stages[0].samples,undefined,"live updates must not resend full history");
context.stageTelemetryStore[1].data.stage_rssi_age_ms = 6001;
assert.equal(buildLink(false).stages[0].rssi,null,"expired RSSI must remain unknown, never 0 dBm");
context.stageTelemetryStore[1].data.stage_rssi_age_ms = 0;
context.dashboardStageLinkChartSamples[1][1].time = now-6001;
packet = buildLink(false);
assert.equal(packet.stages[0].available,false);
assert.equal(packet.stages[0].hz,null,"stale link telemetry must not look live");
context.dashboardStageLinkChartSamples[1][1].time = now-100;
// Stage 2 no longer has a companion card, but its shared GCS relay semantics remain intact.
context.flashLinkStage2Route = "relay";
context.stageTelemetryStore[2] = {valid:true,updatedAt:now-100,data:{stage_rx_hz:35,stage_loss_permille:12}};
const relay = vm.runInContext("getDashboardStageLinkSnapshot(2)",context);
assert.equal(relay.rssiDbm,-74,"stage 2 relay uses the existing first-hop RSSI");
assert.equal(relay.rxHz,35,"relay RSSI must not replace the stage 2 RX rate");
let quick = buildQuick({sample:{sp:1,s:0,al:1,r:5,sr:1,ignition_delay_ms:1250,ignition_delay_valid:1,gr:3,gp:4,gyw:5,gx:999,chip_temp_c:31.9,bp:70}}, {connected:true});
assert.equal(quick.arm,"ON","physical ARM must win over software state");
assert.equal(quick.armLocked,true);
assert.equal(quick.pyro,"CH1, CH3");
assert.equal(quick.storage,"READY");
assert.equal(quick.delaySeconds,1.25);
assert.equal("perf" in quick,false);
assert.match(read("scripts/ui/desktop/split-display.js"),/getElementById\("splitQuickData"\)\.classList\.toggle\("is-two-stage", !single\);/);
assert.doesNotMatch(read("ui/shared/telemetry-display.html"),/GYRO [XYZ]|splitQuick(Perf|State)"/,"attitude angles are not called gyro rates");
assert.match(read("ui/shared/telemetry-display.html"),/id="splitQuickAccelerationItem" class="split-two-stage-item"/,"one stage reads the acceleration in the chart");
assert.match(read("ui/shared/telemetry-display.html"),/legend-item--g"[^>]*><i><\/i>G <b id="splitDisplayTotalG">/);
assert.match(read("scripts/ui/desktop/split-display.js"),/write\("splitDisplayTotalG", format\(snapshot\.gforce,2\)\)/);
assert.deepEqual(Array.from(quick.attitude),[3,4,5],"gyro attitude degrees must not use angular rates");
assert.equal(quick.power,"70%");
// Radio frames carry the switch and the result, not the lock: ARM that is on all the same must not read as a plain OFF.
quick = buildQuick({sample:{s:1,sp:0,r:2}}, {connected:true});
assert.deepEqual([quick.arm,quick.armLocked,quick.pyro],["OFF (BOARD ON)",false,"CH2"]);
quick = buildQuick({sample:{s:1,sp:0,al:1}}, {connected:true});
assert.deepEqual([quick.arm,quick.armLocked,quick.pyro],["OFF",true,"--"],"the lock travels on its own");
quick = buildQuick({sample:{ignition_delay_ms:0,ignition_delay_valid:0},derived:{rollDeg:55}}, {connected:false});
assert.equal(quick.delaySeconds,null);
assert.equal(quick.arm,"--");assert.equal(quick.pyro,"--");assert.equal(quick.storage,"--");
assert.deepEqual(Array.from(quick.attitude),[null,null,null],"missing selected-stage attitude must not use ground-board attitude");
// Directly connected: the board's angles, the app's own estimate when the board has none, and the zero setting of the main view.
{
  const direct = (sample,derived={rollDeg:7,pitchDeg:8,yawDeg:9})=>Array.from(buildQuick({sample,derived},{connected:true}).attitude);
  context.stageTelemetryModeActive = false;context.formatQuickTimeDisplay = ()=>"";
  assert.deepEqual(direct({ga:1,gr:1,gp:2,gyw:3}),[1,2,3]);
  assert.deepEqual(direct({ga:0,gr:0,gp:0,gyw:0}),[7,8,9]);
  context.getGyroDisplayRollDeg = value=>value-1;
  assert.deepEqual(direct({ga:1,gr:1,gp:2,gyw:3}),[0,2,3]);
  context.simEnabled = true;
  assert.deepEqual(direct({ga:1,gr:1,gp:84,gyw:3}),[1,84,3],"a simulation has no zero setting, as in the main view");
  context.isReplayDataSourceActive = true;
  assert.deepEqual(direct({ga:1,gr:1,gp:84,gyw:3}),[0,84,3],"a replay is not the simulation");
  context.simEnabled = context.isReplayDataSourceActive = false;
  // ARAEA-I keeps an output that was on; the PYRO cell of a two-stage mission shows the present state.
  vm.runInContext("flightRecord = Object.assign(createFlightRecord('live'),{firedOutputs:2})",context);
  const pyro = (r,singleStage)=>buildQuick({sample:{r}},{connected:true},singleStage).pyro;
  assert.deepEqual([pyro(0,true),pyro(4,true),pyro(undefined,true),pyro(0,false)],["CH2","CH2, CH3","CH2","ALL OFF"]);
  context.simEnabled = true;assert.equal(pyro(0,true),"ALL OFF","not from another data source");context.simEnabled = false;
  vm.runInContext("flightRecord = createFlightRecord()",context);
  context.getGyroDisplayRollDeg = value=>value;
  context.gyroAttitudeReady = false;
  assert.deepEqual(direct({ga:0,gr:0,gp:0,gyw:0},{rollDeg:0,pitchDeg:0,yawDeg:0}),[null,null,null],"no upright rocket before there is an attitude");
  assert.deepEqual(direct({ga:1,gr:1,gp:2,gyw:3}),[1,2,3]);
  context.gyroAttitudeReady = true;
  // An output that is on although it should not be locks the controls; the second screen says so like the main one.
  context.lockoutLatched = true;assert.equal(buildQuick({sample:{r:0}},{connected:true}).pyro,"ERROR");context.lockoutLatched = false;
  context.stageTelemetryModeActive = true;
}
// The same data over radio on the main screen: the whole function runs, and ARM and the outputs read alike.
{
  const shell = read("scripts/flash7-shell.js"), shown = {};
  const names = ["syncDashboardSelectedStageTelemetry","readArmDisplay","showQuickArm","readPyroDisplay"];
  const note = {}, cells = new Proxy({},{get:(target,key)=>target[key] ||= {id:key,dataset:{},querySelector:()=>note}});
  const main = vm.createContext({el:cells,stageTelemetryModeActive:true,isFlightModeUi:()=>true,dashboardTelemetryStageId:1,
    stageTelemetryStore:{1:{valid:true,connected:true,altitudeM:12,speedMps:3,data:{s:1,sp:0,r:6,gr:1,gp:2,gyw:3}}},stageTelemetryPhaseLabel:()=>"COASTING",
    updateNumValue:(node,text)=>{shown[node.id] = text;},setStageTelemetryText:(node,text)=>{shown[node.id] = text;},setQuickItemStatus(){},setStageTelemetryClass(){}});
  vm.runInContext(names.map(name=>shell.match(new RegExp("^    function "+name+"\\([\\s\\S]*?^    \\}\\n","m"))[0]).join("")+"syncDashboardSelectedStageTelemetry();",main);
  assert.deepEqual([shown.quickSw,note.textContent,note.hidden,shown.stageSelectedArm],["OFF","(BOARD ON)",false,"OFF (BOARD ON)"]);
  assert.deepEqual([shown.quickMetricPyro,shown.stageSelectedPyro,shown.stageSelectedGyroY],["CH2,CH3","CH2,CH3","2.0"]);
  main.stageTelemetryStore[1] = {valid:false};vm.runInContext("syncDashboardSelectedStageTelemetry()",main);
  assert.deepEqual([shown.quickSw,note.hidden,shown.stageSelectedPyro],["--",true,"--"]);
}
// The DROGUE and MAIN outputs by name: live, and unknown without a connection or a value.
{
  const display = read("scripts/ui/desktop/split-display.js"), texts = {}, lit = {}, failed = {};
  const show = vm.runInNewContext("let lastPyro;("+display.match(/function applyPyroOutputs\([\s\S]*?\n  \}\n/)[0]+")",{write:(id,value)=>{texts[id] = value;},
    document:{getElementById:id=>({parentNode:{classList:{toggle:(name,on)=>{({"is-on":lit,"is-error":failed})[name][id] = on;}}}})}});
  const state = (pyro,connected=true)=>{show(pyro,connected);return [texts.splitQuickDroguePyro,lit.splitQuickDroguePyro,texts.splitQuickMainPyro,lit.splitQuickMainPyro];};
  assert.deepEqual(state("ALL OFF"),["OFF",false,"OFF",false]);
  assert.deepEqual(state("CH1"),["OFF",false,"OFF",false],"the ignition output is neither of them");
  assert.deepEqual(state("CH2"),["ON",true,"OFF",false]);
  assert.deepEqual(state("CH1, CH2, CH3"),["ON",true,"ON",true]);
  assert.ok(!failed.splitQuickDroguePyro && !failed.splitQuickMainPyro);
  assert.deepEqual(state("ERROR"),["ERR",false,"ERR",false]);assert.ok(failed.splitQuickDroguePyro && failed.splitQuickMainPyro);
  assert.deepEqual(state("CH2",false),["ON",true,"--",false],"a fired output stays ON without a connection");
  for(const [pyro,connected] of [["ERROR",false],["ALL OFF",false],["--",true],["",true],[undefined,true],[null,false]]) assert.deepEqual(state(pyro,connected),["--",false,"--",false]);
  assert.match(read("scripts/flash7-shell.js"),/ARAEA_PYRO = Object\.freeze\(\{ignition:1, drogue:2, main:3\}\)/);
  assert.match(display,/\["splitQuickDroguePyro","CH2"\],\["splitQuickMainPyro","CH3"\]/,"the same channels as ARAEA_PYRO");
  assert.equal((display.match(/applyPyroOutputs\(null, false\)/g) || []).length,1,"cleared with the data");
  assert.match(display,/applyPyroOutputs\(lastPyro, false\)/,"and kept when the data stops");
  const arm = vm.runInNewContext("("+display.match(/function applyArm\([\s\S]*?\n  \}\n/)[0]+")",{write:(id,value)=>{texts[id] = value;}});
  for(const [value,locked,shown,note] of [["ON",false,"ON",""],["OFF",true,"OFF","(LOCK ON)"],["--",true,"--","(LOCK ON)"],["OFF (BOARD ON)",false,"OFF","(BOARD ON)"],[undefined,false,"--",""]]){
    arm(value,locked);assert.deepEqual([texts.splitQuickArm,texts.splitQuickArmNote],[shown,note]);
  }
  // Every simulation counts its pitch from the horizon, also that of two stages; the main view does the same.
  assert.match(display,/elevation:!!snapshot\.simulation, stale/);
  assert.match(read("scripts/flash7-core.js"),/if\(flightRecordSource\(\) === "sim"\)\{\s+primary = scene\.launchPadActive/);
}
// 3D attitude picture: it turns like the main view, shows nothing unknown, and stops drawing when it has arrived.
{
  const view = require("../scripts/ui/shared/attitude-view.js"), core = read("scripts/flash7-core.js"), main = vm.createContext({});
  const take = (source,name,indent)=>source.match(new RegExp("^"+indent+"function "+name+"\\([\\s\\S]*?^"+indent+"\\}\\n","m"))[0];
  vm.runInContext("const DEG_TO_RAD=Math.PI/180;"+["vec3Length","vec3Normalize","quatNormalize","quatMul","quatFromAxisAngle","quatFromVehicleUiEuler"].map(name=>take(core,name,"    ")).join("")+
    take(read("scripts/ui/shared/scene3d-launch-pad.js"),"getGyroLaunchVehicleQuat",""),main);
  const near = (a,b)=>assert.ok(Math.abs(Array.from(a).reduce((sum,n,i)=>sum+n*b[i],0)) > 1-1e-9,a+" != "+b);
  for(let i=0;i<400;i++){
    const angles = [(i*37)%360-180,(i*23)%181-90,(i*71)%360-180];
    main.a = angles;
    near(vm.runInContext("quatFromVehicleUiEuler(a[0],a[1],a[2])",main),view.pose(angles));
    near(vm.runInContext("getGyroLaunchVehicleQuat(a[1],a[2],a[0])",main),view.pose(angles,true));
    const project = view.projector(200,150);
    for(const face of view.visibleFaces(view.pose(angles))) for(const point of face.points){
      const [x,y] = project(point);assert.ok(x>0 && x<200 && y>0 && y<150,"the rocket stays inside the panel");
    }
  }
  assert.ok(view.rotate(view.pose([0,0,0]),[0,1,0])[1] > .999);assert.ok(view.rotate(view.pose([0,90,0],true),[0,1,0])[1] > .999);
  let fills = 0,alpha = 1,now = 0,queue = [];
  const pen = new Proxy({fill:()=>{fills++;}},{get:(target,key)=>key==="globalAlpha" ? alpha : target[key] || (()=>{}),set:(target,key,value)=>{if(key==="globalAlpha" && value<1) alpha = value;return true;}});
  Object.assign(globalThis,{requestAnimationFrame:callback=>queue.push(callback),cancelAnimationFrame:()=>{queue = [];}});
  const picture = view.create({clientWidth:200,clientHeight:150,getContext:()=>pen});
  const run = ()=>{let frames = 0;while(queue.length && frames<500){now += 16;frames++;queue.shift()(now);}return frames;};
  globalThis.performance.now = ()=>now;
  assert.equal(fills,0);picture.update([null,null,null]);assert.equal(fills,0,"no rocket without an attitude");
  picture.update([0,0,0]);assert.ok(fills>20);assert.equal(run(),0);
  fills = 0;picture.update([0,60,0]);const frames = run();assert.ok(frames>10 && frames<200,"smooth, and it ends: "+frames);assert.ok(fills>100);
  fills = 0;picture.update([0,60,0]);assert.equal(run(),0);assert.equal(fills,0,"an unchanged attitude costs nothing");
  assert.equal(alpha,1);picture.fade();assert.ok(alpha<1,"old values are dimmed");
  fills = 0;picture.fade();assert.equal(fills,0,"once is enough");picture.update([0,60,0]);assert.ok(fills>20,"and bright again with the next sample");
  fills = 0;picture.update(null);assert.equal(fills,0);picture.dispose();
}
assert.equal(vm.runInContext('formatFlashLinkChartValue(null,{unit:"dBm",digits:0})',context),"-- dBm");
const simulatedSample={simulation_profile:"araea_i_10000ft",flight_phase:"COASTING",flight_step:"braking",st:0};
Object.assign(context,{window:{Flash7:{telemetryStore:{getSnapshot:()=>({sample:simulatedSample,derived:{},receivedAt:now})}}},simEnabled:true,isReplayDataSourceActive:false,isReplayScreenActive:false,connOk:false,serialConnected:false,wsConnected:false,cameraHudActiveStageId:1,buildCameraHudStageValues:values=>values,readCameraGyroRates:()=>[0,0,0]});
context.el.statusPill={textContent:"SEQUENCE"};
Object.assign(context,{selectedMotorName:"MOTOR A",DEFAULT_MISSION_NAME:"DEFAULT MISSION"});
assert.equal(vm.runInContext('buildDesktopSplitSnapshot().mission',context),"MOTOR A");
context.el.missionName={value:" ARAEA-I MISSION "};
assert.equal(vm.runInContext('buildDesktopSplitSnapshot().mission',context),"ARAEA-I MISSION","companion keeps the mission name without the 3D view label");
assert.equal(vm.runInContext('buildDesktopSplitSnapshot().state',context),"BRAKING","companion shows the simulated flight state instead of legacy sequence state");
assert.equal(vm.runInContext('buildDesktopSplitSnapshot().timeline.active',context),"braking");
simulatedSample.st=1;simulatedSample.flight_step="count";
assert.equal(vm.runInContext('buildDesktopSplitSnapshot().state',context),"COUNTDOWN");
context.isReplayDataSourceActive=true;
assert.equal(vm.runInContext('buildDesktopSplitSnapshot().state',context),"SEQUENCE","replay retains its recorded status");
console.log("FLASH7 split telemetry: PASS (quick-data fields, units, stage isolation, RSSI age, displayed link only, 30-second history, bounded updates)");
const timeline=context.buildDesktopMissionTimeline;
const available={available:true};
assert.equal(timeline({st:0},available).active,"standby");
assert.equal(timeline({st:1,td:5000},available).active,"count");
assert.equal(timeline({st:1,td:5000},available).progress,1.5/8,"countdown interpolates toward ignition");
assert.equal(timeline({st:2},available).active,"ignition");
for(const [code,active] of [[1,"powered"],[2,"coasting"],[3,"descent"],[4,"landed"]]){
  assert.equal(timeline({st:0,flight_phase_code:code},available).active,active);
}
assert.equal(timeline({deployment_state:2},available).active,"separation");
assert.equal(timeline({deployment_state:2,deployment_flags:8},available).active,"standby","failed servo cannot advance the timeline");
assert.equal(timeline({deployment_flags:32},available).active,"ejection");
assert.equal(timeline({deployment_flags:96},available).active,"standby");
assert.equal(timeline({flight_phase_code:4,deployment_flags:32},available).active,"landed","landing wins over old deployment bits");
// One stage: the flight states of PDR p.93 with the countdown and the ignition; each parachute is one step.
const sample={st:0,flight_phase_code:2},one={available:true,singleStage:true},single=timeline(sample,one);
assert.deepEqual(Array.from(single.steps),["standby","count","ignition","powered","coasting","braking","apogee","drogue","main","landed"]);
assert.equal(single.active,"coasting");assert.equal(single.progress,4/9);
assert.equal(timeline({st:0,flight_phase_code:2,flight_step:"braking"},one).active,"braking","the simulation names its step");
assert.equal(timeline({st:0,flight_phase_code:2,flight_step:"separation"},one).active,"coasting","an unknown step falls back to the board phase");
assert.equal(timeline({st:0,flight_phase_code:2,flight_step:"braking"},available).active,"coasting","two-stage missions keep their own steps");
for(const [data,active] of [
  [{st:0},"standby"],[{st:2},"ignition"],[{flight_phase_code:1},"powered"],[{flight_phase_code:3},"apogee"],
  [{flight_phase_code:3,deployment_state:2},"drogue"],[{flight_phase_code:3,deployment_state:2,deployment_flags:8},"apogee"],
  [{flight_phase_code:3,deployment_state:3},"main"],[{flight_phase_code:3,deployment_state:2,deployment_flags:32},"main"],
  [{flight_phase_code:3,deployment_state:3,deployment_flags:64},"drogue"],[{flight_phase_code:4,deployment_state:3},"landed"],
  [{deployment_state:2},"drogue"],[{deployment_state:3},"main"],[{deployment_state:2,deployment_flags:8},"standby"],
  [{flight_phase_code:3,flight_step:"drogue-ejection"},"drogue"],[{flight_phase_code:3,flight_step:"drogue-descent"},"drogue"],
  [{flight_phase_code:3,flight_step:"main-ejection"},"main"],[{flight_phase_code:3,flight_step:"main-descent"},"main"]
]) assert.equal(timeline(data,one).active,active,JSON.stringify(data));
assert.equal(timeline({st:1,td:5000},one).progress,1.5/9);
assert.equal(available.singleStage,undefined);assert.equal(timeline(sample,available).steps.length,9,"two-stage missions keep nine steps");
assert.equal(timeline(sample,{available:false}).active,null,"unavailable telemetry has no fabricated active phase");
assert.deepEqual(sample,{st:0,flight_phase_code:2},"timeline derivation cannot mutate the received sample");
context.cameraHudActiveStageId=2;
context.stageTelemetryStore[2].valid=false;
assert.equal(context.buildDesktopSplitSnapshot().timeline.active,null,"missing selected stage cannot borrow the other stage's sequence");
console.log("FLASH7 companion sequence: PASS (all flight phases, countdown interpolation, deployment failures, single-stage mission, missing-stage isolation)");
