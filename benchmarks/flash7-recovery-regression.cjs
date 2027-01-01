const assert=require('node:assert/strict');
const recovery=require('../scripts/ui/shared/recovery-estimator.js');
const schema=require('../scripts/ui/shared/mission-snapshot.js');
const {renderSource}=require('../scripts/flash7-sources.cjs');
const fs=require('node:fs'),vm=require('node:vm');
const near=(a,b,t=.01)=>assert.ok(Math.abs(a-b)<=t,`${a} != ${b}`);
const start=1000000,origin={lat:35.15,lon:128.1};
const sample=(seconds,extra={})=>({timestamp:start+seconds*1000,epochId:'mission-a',stageId:1,phase:'DESCENT',altitudeM:1000-7*seconds,verticalSpeedMps:-7,gps:{...recovery.moved(origin,5*seconds,0),fix:true,ageMs:0,accuracyM:5},chuteCommanded:true,...extra});
const e=recovery.createEstimator();let state;
for(let t=0;t<=20;t++)state=e.update(sample(t),start+t*1000);
near(state.verticalSpeedMps,-7);assert.equal(state.chute,'inferred');assert.ok(state.landing);
near(state.landing.etaSec,860/7);assert.ok(state.landing.radiusM>state.target.uncertaintyM);
near(recovery.offset(state.target,state.landing).east,5*state.landing.etaSec,2);
assert.equal(e.snapshot(start+26000).landing,null,'stale telemetry suppresses landing prediction');
assert.equal(e.snapshot(start+26000).status,'stale');
assert.equal(recovery.guidance(e.snapshot(start+26000).target,origin,{headingDeg:0,pitchDeg:0}),null,'stale GPS cannot guide an antenna');
const measured=e.snapshot(start+20000).target;
state=e.update(sample(21,{gps:{lat:60,lon:20,fix:true,ageMs:0,accuracyM:5}}),start+21000);
assert.equal(state.status,'gps-rejected');assert.ok(recovery.bearingDistance(measured,state.target).distanceM<100,'GPS jump is rejected');
state=e.update(sample(22,{stageId:2,gps:null,altitudeM:null,verticalSpeedMps:null,chuteCommanded:false}),start+22000);
assert.equal(state.target,null,'stage switch does not borrow GPS from another stage');assert.equal(state.chute,'unknown');assert.equal(state.verticalSpeedMps,null);
const fast=recovery.createEstimator();for(let tick=0;tick<=200;tick++)state=fast.update(sample(tick/10),start+tick*100);assert.equal(state.velocityKnown,true,'10 Hz input accumulates a velocity baseline');near(recovery.offset(state.target,state.landing).east,5*state.landing.etaSec,2);
const unknown=recovery.createEstimator();
for(let t=0;t<10;t++)state=unknown.update(sample(t,{gps:null,chuteCommanded:false}),start+t*1000);
assert.equal(state.target,null);assert.equal(state.landing,null);assert.equal(state.chute,'unknown','stable descent alone cannot confirm a parachute');
state=unknown.update(sample(10,{gps:null,chuteConfirmed:true}),start+10000);assert.equal(state.chute,'confirmed','only explicit feedback confirms deployment');
const ascent=recovery.createEstimator();for(let t=0;t<10;t++)state=ascent.update(sample(t,{phase:'POWERED_FLIGHT',altitudeM:t*100,verticalSpeedMps:100,chuteCommanded:false}),start+t*1000);assert.equal(state.landing,null,'ascent is not extrapolated as constant-rate landing');
const grounded=recovery.createEstimator();for(let t=0;t<15;t++)state=grounded.update(sample(t,{altitudeM:0,verticalSpeedMps:0,gps:{...origin,fix:true,ageMs:0},chuteCommanded:false,phase:'PRE_FLIGHT'}),start+t*1000);assert.equal(state.landed,null,'prelaunch stationary samples are not landing');
const touchdown=recovery.createEstimator();for(let t=0;t<40;t++)state=touchdown.update(sample(t,{altitudeM:t<10?100-t*10:0,gps:{...origin,fix:true,ageMs:0},verticalSpeedMps:t<10?-10:0}),start+t*1000);assert.equal(state.landed,'inferred');assert.equal(state.landing.etaSec,0);
const highGround=recovery.createEstimator({groundOffsetM:100});for(let t=0;t<10;t++)state=highGround.update(sample(t),start+t*1000);near(state.landing.etaSec,(1000-63-100)/7);near(state.target.heightM,937,0.01,'antenna elevation retains launch-relative altitude even with elevated landing terrain');
const future=highGround.snapshot(start+10000);highGround.update(sample(3),start+10000);assert.equal(highGround.snapshot(start+10000).target.ageMs,future.target.ageMs,'out-of-order samples do not rewind state');
// ARAEA-I: Drogue 24.8 m/s, from 457.2 m the Main 6.1 m/s.
{
 const plan=recovery.ARAEA_DESCENT,sim=fs.readFileSync('scripts/ui/shared/araea-flight-sim.js','utf8');
 const simContext=vm.createContext({});vm.runInContext(sim.match(/const ARAEA_FLIGHT_SIM = Object\.freeze\(\{[\s\S]*?\}\);/)[0]+'globalThis.sim=ARAEA_FLIGHT_SIM;',simContext);
 assert.deepEqual([plan.drogueMps,plan.mainAltitudeM,plan.mainMps],[simContext.sim.drogueFallMps,simContext.sim.mainAltitudeM,simContext.sim.mainFallMps],'the estimate and the simulation fall alike');
 const fall=({two=true,drogue=24.8,main=6.1,ground=0,top=3048}={})=>{
  const e=recovery.createEstimator({groundOffsetM:ground}),rows=[];let t=start,h=top-400;
  const put=(vertical)=>{t+=100;h=Math.max(ground,h+vertical/10);const r=e.update({timestamp:t,epochId:'a',stageId:1,altitudeM:h,phase:vertical>0?'COAST':'DESCENT',chuteCommanded:vertical<0,verticalSpeedMps:vertical,twoCanopies:two,gps:{...origin,fix:true,ageMs:0}},t);if(vertical<0)rows.push({t,h,eta:r.landing&&r.landing.etaSec,state:r.landing&&r.landing.state,chute:r.chute});};
  while(h<top)put(50);while(h>ground&&rows.length<4000)put(-(h>457.2?drogue:main));
  const end=rows.at(-1).t;return at=>{const r=rows.find(row=>row.h<=at);return{...r,left:(end-r.t)/1000};};
 };
 const normal=fall();for(const h of [2700,1500,500,455,300,100]){const r=normal(h);near(r.eta,r.left,2);assert.equal(r.state,'descent','stable at '+h);assert.equal(r.chute,'inferred');}
 const early=normal(2960);near(early.eta,early.left,3);assert.notEqual(early.state,'descent','the first seconds of the fall confirm nothing');
 const hill=fall({ground:100});for(const h of [1500,300])near(hill(h).eta,hill(h).left,2,'ground above the launch point');
 const failed=fall({main:24.8});near(failed(440).eta,440/6.1,3);near(failed(250).eta,failed(250).left,2,'a Main that did not open shows after its opening time');assert.notEqual(failed(250).state,'descent');
 const tooFast=fall({drogue:60});assert.notEqual(tooFast(1500).state,'descent');near(tooFast(1500).eta,tooFast(1500).left,3);
 const pioneer=fall({two:false,drogue:7,main:7,top:1000})(500);near(pioneer.eta,500/7,1,'a mission without this pair keeps its measured speed');
 const panel=fs.readFileSync('scripts/ui/shared/recovery-panel.js','utf8');assert.match(panel,/twoCanopies: Array\.isArray\(steps\) && steps\.length > 0 && !steps\.includes\('separation'\)/);
}
const across=recovery.bearingDistance({lat:0,lon:179.9},{lat:0,lon:-179.9});near(across.bearingDeg,90);near(across.distanceM,22239,2);
near(recovery.orientationAxis(0,0,0,0).headingDeg,0);near(recovery.orientationAxis(90,0,0,0).headingDeg,270);near(recovery.orientationAxis(0,45,0,0).pitchDeg,45);near(recovery.orientationAxis(0,0,0,90).headingDeg,270);assert.equal(recovery.orientationAxis(null,0,0,0),null);
const pointing=recovery.guidance({lat:origin.lat+.001,lon:origin.lon,ageMs:0,heightM:100,uncertaintyM:5},{...origin,accuracyM:5},{headingDeg:350,pitchDeg:0});near(pointing.yawErrorDeg,10);assert.ok(pointing.elevationDeg>40&&pointing.elevationDeg<45);
assert.equal(recovery.guidance({lat:origin.lat+.001,lon:origin.lon,ageMs:0,heightM:null},origin,null).elevationDeg,null,'missing barometer never becomes zero elevation');
const payload={version:1,runId:'test',sampleAgeMs:0,telemetry:{stageId:1,receivedAt:start,gyro:[0,null,1],timeline:{steps:['standby','descent'],active:'descent',progress:.8},quick:{arm:'ON'},connected:true},recovery:{phase:'DESCENT',altitudeM:1000,gps:{lat:35.15,lon:128.1,fix:true,ageMs:0}}};
const normalized=schema.normalize(payload);assert.equal(normalized.telemetry.timeline.active,'descent');assert.equal(normalized.telemetry.gyro[1],null);assert.equal(normalized.recovery.verticalSpeedMps,null);assert.equal(schema.normalize({...payload,version:2}),null);assert.equal(schema.normalize({...payload,telemetry:{stageId:3}}),null);
const epoch=Date.now(),dated=schema.normalize({...payload,sentAt:epoch,telemetry:{...payload.telemetry,receivedAt:epoch,linkQuality:{now:epoch,stages:[{stageId:1,time:epoch}]}}});for(const clean of [dated,schema.normalize(dated)]){assert.equal(clean.sentAt,epoch);assert.equal(clean.telemetry.receivedAt,epoch);assert.equal(clean.telemetry.linkQuality.now,epoch);assert.equal(clean.telemetry.linkQuality.stages[0].time,epoch);}assert.equal(schema.normalize({...payload,sentAt:Infinity}).sentAt,null);
const dirty=schema.normalize({...payload,recovery:{gps:{lat:999,lon:0,ageMs:null},altitudeM:''},command:'PYRO FIRE',hostToken:'secret'});assert.equal(dirty.recovery.gps.lat,null);assert.equal(dirty.recovery.altitudeM,null);assert.ok(!('command'in dirty));assert.ok(!('hostToken'in dirty));
const welcome=fs.readFileSync('scripts/ui/shared/welcome-screen.js','utf8');
const elements=new Map(),element=()=>({hidden:true,dataset:{welcomeView:'flight'},setAttribute(name,value){this[name]=value;},classList:{contains:()=>false}});
const ctx=vm.createContext({el:{welcomeConnectScreen:element()},document:{getElementById(id){if(!elements.has(id))elements.set(id,element());return elements.get(id);}},isVerifiedBoardTransportConnected:()=>false});vm.runInContext(welcome,ctx);const independentToggle=ctx.document.getElementById('welcomeOnlineBtn');independentToggle.setAttribute('aria-checked','true');vm.runInContext("setWelcomeSimulationChoicesVisible(true,false)",ctx);assert.equal(ctx.el.welcomeConnectScreen.dataset.welcomeView,'flight');assert.equal(ctx.document.getElementById('welcomeSimulationChoices').hidden,false);assert.equal(independentToggle['aria-checked'],'true','simulation popover preserves online switch');vm.runInContext("setWelcomeStartView('flight')",ctx);assert.equal(independentToggle['aria-checked'],'true','flight navigation preserves online switch');
const welcomeHtml=renderSource('ui/shared/welcome-screen.html');assert.ok(welcomeHtml.includes('role="switch" aria-checked="false"'));assert.ok(!welcomeHtml.includes('data-mission-demo'));assert.ok(!welcomeHtml.includes('welcomeOnlinePane'));
const viewer=renderSource('ui/shared/mission-viewer.html');assert.ok(viewer.includes('data-mission-join-form'));assert.ok(!viewer.includes('data-recovery-sensors'));assert.ok(!viewer.includes('data-recovery-stop-sensors'));assert.ok(!viewer.includes('data-camera-sensors'));assert.ok(!viewer.includes('flash7-transport.js'));assert.ok(!viewer.includes('flash7-command.js'));
// Exercise the actual GCS snapshot bridge with simulation telemetry, not only the demo fixture.
let bridgeTick,bridgePacket;
const bridgeNow=Date.now(),bridgeDisplay={stageId:1,receivedAt:bridgeNow,simulation:true,connected:true,quick:{},mission:'ARAEA-I',timeline:{steps:['standby','descent'],active:'descent',progress:.8}},bridgeSample={bo:1,alt_m:180,vertical_speed_mps:-7,gps_lat:35.15,gps_lon:128.1,gps_alt:200,gps_fix:1,gps_age_ms:0,flight_phase:'DESCENT',simulation_profile:'araea_i_10000ft'};
const bridgeContext=vm.createContext({setGyroLandingEstimate(){},window:{Flash7:{createScope:()=>({listen(){},add(){},dispose(){},interval(fn){bridgeTick=fn;}}),createSplitSessionId:()=> 'sim-bridge',telemetryStore:{getSnapshot:()=>({sample:bridgeSample,receivedAt:bridgeNow})},missionSchema:{normalize(value){bridgePacket=schema.normalize(value);return bridgePacket;}}}},document:{getElementById:()=>null,querySelector:()=>null,querySelectorAll:()=>[]},URLSearchParams,location:{search:''},el:{welcomeConnectScreen:{dataset:{welcomeView:'flight'}}},uiSettings:{},getDisplayOperationModeValue:()=> 'flight',buildDesktopSplitSnapshot:()=>structuredClone(bridgeDisplay),getActiveGyroTelemetryData:value=>value,extractTelemetryGeo:value=>({lat:value.gps_lat,lon:value.gps_lon,alt:value.gps_alt}),simEnabled:true,isReplayDataSourceActive:false,isReplayScreenActive:false,stageTelemetryModeActive:false,stageTelemetryStore:{},parachuteDeployLatched:false,simState:{drogueDeployed:true,mainDeployed:false}});
vm.runInContext(fs.readFileSync('scripts/ui/shared/mission-operations.js','utf8'),bridgeContext);vm.runInContext('initMissionOperations()',bridgeContext);bridgeTick();assert.equal(bridgePacket.telemetry.receivedAt,bridgeNow);assert.equal(bridgePacket.telemetry.simulation,true);assert.equal(bridgePacket.recovery.altitudeM,180);assert.equal(bridgePacket.recovery.gps.fix,true);assert.equal(bridgePacket.recovery.chuteCommanded,true);assert.equal(bridgePacket.recovery.chuteConfirmed,false);
bridgeSample.bo=0;bridgeSample.gps_fix=0;bridgeTick();assert.equal(bridgePacket.recovery.altitudeM,null);assert.equal(bridgePacket.recovery.gps.fix,false);
console.log('FLASH7 recovery: PASS (geographic pointing, screen rotation, barometer descent, Drogue and Main, terrain offset, GPS rejection, stale data, stage isolation, chute evidence, touchdown, schema and online toggle)');

// The start-screen online switch publishes the current simulator or live feed through one connection.
async function verifyPublishSwitch(){
  const handlers=new Map(),toggle={setAttribute(name,value){this[name]=value;}},settings={open:false},keyField={value:'x'.repeat(32)},startButton={disabled:false};
  let submitPromise,tick,clock=bridgeNow,sent=[],closed=0,clients=0;
  const form={querySelector(selector){return {'[data-mission-publish-key]':keyField}[selector];},requestSubmit(){submitPromise=handlers.get(form).submit({preventDefault(){},currentTarget:form});}};
  const list=selector=>({'[data-mission-publish-form]':[form],'[data-mission-publish-key]':[keyField],'[data-mission-start]':[startButton]}[selector]||[]);
  const context=vm.createContext({...bridgeContext,Date:class extends Date{static now(){return clock;}},URL,AbortController,document:{baseURI:'https://flash7.kro.kr/flash7.html',getElementById:id=>id==='welcomeOnlineBtn'?toggle:id==='welcomeOnlineSettings'?settings:null,querySelector:()=>null,querySelectorAll:list},fetch:async()=>({ok:true,json:async()=>({code:'ABCDEFGH',hostToken:'private-test-token',expiresAt:clock+7200000})}),window:{Flash7:{createScope:()=>({listen(node,event,fn){if(node){if(!handlers.has(node))handlers.set(node,{});handlers.get(node)[event]=fn;}},add(){},interval(fn){tick=fn;}}),createSplitSessionId:()=> 'switch-test',telemetryStore:{getSnapshot:()=>({sample:{...bridgeSample,bo:1,gps_fix:1},receivedAt:clock})},missionSchema:schema,missionConfig:{configuredEndpoint:()=> 'https://relay.example',viewerUrl:code=>'https://flash7.kro.kr/mission.html#code='+code},missionClient:{endpoint:value=>value,createClient(){clients++;return {connect(){},send(value){sent.push(value);},close(){closed++;}};}}}}});
  vm.runInContext(fs.readFileSync('scripts/ui/shared/mission-operations.js','utf8'),context);vm.runInContext('initMissionOperations()',context);
  handlers.get(toggle).click();await submitPromise;assert.equal(toggle['aria-checked'],'true');tick();assert.equal(sent.length,1);assert.equal(sent[0].telemetry.simulation,true);
  context.simEnabled=false;bridgeDisplay.simulation=false;clock+=100;tick();assert.equal(sent.length,2);assert.equal(sent[1].telemetry.simulation,false);assert.equal(clients,1,'switching simulator/live does not create another mission connection');
  handlers.get(toggle).click();clock+=100;tick();assert.equal(toggle['aria-checked'],'false');assert.equal(sent.length,2,'switch off stops both data sources');assert.equal(closed,1);bridgeDisplay.simulation=true;
}
verifyPublishSwitch().then(()=>console.log('FLASH7 online switch: PASS (independent mode, same simulator/live publisher, stop)')).catch(error=>{console.error(error);process.exitCode=1;});

const configuredSource=fs.readFileSync('scripts/ui/shared/mission-config.js','utf8'),localService=vm.createContext({location:{hostname:'127.0.0.1'}}),productionService=vm.createContext({location:{hostname:'flash7.kro.kr'}});vm.runInContext(configuredSource,localService);vm.runInContext(configuredSource,productionService);assert.equal(localService.Flash7.missionConfig.configuredEndpoint(),productionService.Flash7.missionConfig.configuredEndpoint(),'normal local preview uses the deployed service');const localDebug=vm.createContext({location:{hostname:'127.0.0.1',search:'?local_relay=1'}});vm.runInContext(configuredSource,localDebug);assert.equal(localDebug.Flash7.missionConfig.configuredEndpoint(),'http://127.0.0.1:8787');const filePreview=vm.createContext({location:{hostname:'',protocol:'file:'}});vm.runInContext(configuredSource,filePreview);assert.throws(()=>filePreview.Flash7.missionConfig.configuredEndpoint(),/HTTPS/);assert.match(productionService.Flash7.missionConfig.configuredEndpoint(),/^https:\/\/[^/]+\.workers\.dev$/);const unconfiguredService=vm.createContext({location:{hostname:'flash7.kro.kr'}});vm.runInContext(configuredSource.replace(/const relayOrigin='[^']*'/,"const relayOrigin=''"),unconfiguredService);assert.throws(()=>unconfiguredService.Flash7.missionConfig.configuredEndpoint(),/준비 중/);
assert.ok(!renderSource('ui/shared/mission-publish.html').includes('type="url"'));assert.ok(!viewer.includes('data-mission-join-endpoint'),'viewer asks for access code only');assert.ok(viewer.includes('mission-config.js'),'viewer uses shared deployment service configuration');

const relayConfig=JSON.parse(fs.readFileSync('services/mission-relay/wrangler.jsonc','utf8'));assert.ok(relayConfig.vars.ALLOWED_ORIGINS.split(',').includes('http://127.0.0.1:3000'));assert.ok(!relayConfig.vars.ALLOWED_ORIGINS.includes('*'));const connection=require('../scripts/ui/shared/mission-client.js');assert.match(connection.connectionError(new TypeError('Failed to fetch')),/온라인 서버/);assert.equal(connection.connectionError(new Error('송신 키를 확인하세요.')),'송신 키를 확인하세요.');

const previewLinks=vm.createContext({URL,URLSearchParams,location:{hostname:'127.0.0.1',href:'http://127.0.0.1:3000/flash7.html',search:''}});vm.runInContext(configuredSource,previewLinks);assert.equal(previewLinks.Flash7.missionConfig.viewerUrl('ABCDEFGH'),'https://flash7.kro.kr/mission.html#code=ABCDEFGH','phone links from a local GCS must use the public viewer');previewLinks.location.search='?local_relay=1';assert.equal(previewLinks.Flash7.missionConfig.viewerUrl('ABCDEFGH'),'http://127.0.0.1:3000/mission.html?local_relay=1#code=ABCDEFGH','explicit local relay remains local');
