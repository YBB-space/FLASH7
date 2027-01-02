const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
const recovery=require('../scripts/ui/shared/recovery-estimator.js'),schema=require('../scripts/ui/shared/mission-snapshot.js');
const c=vm.createContext({window:{Flash7:{recovery}},simEnabled:false,isReplayDataSourceActive:false,isReplayScreenActive:false,isFlightModeUi:()=>true});
for(const file of ['araea-flight-sim','flight-record'])vm.runInContext(read('scripts/ui/shared/'+file+'.js'),c);
const run=(code,values={})=>{Object.assign(c,values);return vm.runInContext(code,c);};
const pad={lat:31.05,lon:-103.55};
const feed=(now,values={})=>run('updateFlightRecord(sample)',{sample:{source:'live',now,st:0,phase:0,altitudeM:0,speedMps:0,verticalSpeedMps:0,boardApogeeM:null,
  position:pad,primary:false,secondary:false,channel:0,singleStage:true,...values}});
const record=()=>run('buildFlightRecordSnapshot()');
const reset=()=>run('flightRecord=createFlightRecord()');
const relayMach=mach=>schema.normalize({version:1,telemetry:{stageId:1,mach},recovery:{}}).telemetry.mach;
const near=(a,b,e=1e-6)=>assert.ok(Math.abs(a-b)<=e,a+' != '+b);

// ARAEA-I: the igniter is not fired by the app, so lift-off starts the clock.
feed(0);feed(500,{altitudeM:.4});assert.equal(record(),null,'nothing to show on the pad');
feed(1000,{phase:1,altitudeM:5,speedMps:20});
feed(2000,{phase:2,altitudeM:900,speedMps:308});feed(3000,{phase:2,altitudeM:2990,speedMps:12});
feed(3500,{phase:3,altitudeM:3040,speedMps:4,verticalSpeedMps:-4,boardApogeeM:3048});
let r=record();assert.equal(r.peakAltitudeM,3048,'the board keeps the apogee between two packets');assert.equal(r.peakSpeedMps,308);near(r.peakMach,308/336.8,2e-3);
assert.equal(r.drogue,null);assert.equal(r.main,null);near(r.distanceM,0);
const down={phase:3,primary:true,altitudeM:3036,verticalSpeedMps:-12,speedMps:12};
feed(4500,down);r=record();near(r.drogue.seconds,3.5);assert.equal(r.drogue.altitudeM,3036);assert.equal(r.drogue.approximate,false);
feed(5500,{...down,altitudeM:3000,verticalSpeedMps:-24.8});assert.equal(record().drogue.altitudeM,3036,'the output is recorded once');assert.equal(record().descentWarning,null);
// Outside 20-40 m/s: too fast only after it lasted, too slow only once the Drogue had time to open.
feed(5600,{...down,verticalSpeedMps:-40});feed(5900,{...down,verticalSpeedMps:-12});feed(6000,{...down,verticalSpeedMps:-41});assert.equal(record().descentWarning,null);feed(6900,{...down,verticalSpeedMps:-41});assert.equal(record().descentWarning,null);
feed(7000,{...down,verticalSpeedMps:-41});assert.equal(record().descentWarning,'fast');
feed(7100,{...down,verticalSpeedMps:-20});assert.equal(record().descentWarning,null);
// Main: time to open, then its own reference. A canopy that stays shut is reported.
const slow={...down,secondary:true,altitudeM:456};
feed(8000,{...slow,verticalSpeedMps:-24.8});r=record();near(r.main.seconds,7);assert.equal(r.main.altitudeM,456);
feed(9500,{...slow,verticalSpeedMps:-24});feed(11000,{...slow,verticalSpeedMps:-24});feed(12500,{...slow,verticalSpeedMps:-24});assert.equal(record().descentWarning,null,'the Main is still opening');
feed(13500,{...slow,verticalSpeedMps:-24});feed(14600,{...slow,verticalSpeedMps:-24});assert.equal(record().descentWarning,'fast');feed(14700,{...slow,verticalSpeedMps:-11});assert.equal(record().descentWarning,null);
// Distance from the launch point; an old fix stays as the last position.
const site=recovery.moved(pad,600,600);
feed(15000,{...slow,verticalSpeedMps:-6,position:site});r=record();near(r.distanceM,848.5,1);near(r.bearingDeg,45,.2);assert.equal(r.positionOld,false);
for(let t=16000;t<=21000;t+=1000)feed(t,{...slow,verticalSpeedMps:-6,position:null});r=record();near(r.distanceM,848.5,1);assert.equal(r.positionOld,true);
const landed={phase:4,primary:true,secondary:true,position:site};
feed(22000,landed);r=record();assert.equal(r.landed,true);assert.equal(r.descentMps,null);
feed(23000,{...landed,phase:0,primary:false,secondary:false});assert.equal(record().peakAltitudeM,3048,'a restarted board after landing does not erase the flight');near(record().distanceM,848.5,1);
// The next flight starts clean, from the place where the rocket stands then.
feed(24000,{phase:1,altitudeM:3,position:site});r=record();assert.equal(r.drogue,null);assert.equal(r.peakAltitudeM,3);near(r.distanceM,0);assert.equal(r.landed,false);

// A Main that opened with the Drogue shows as a descent that is too slow; without any output the free fall is too fast.
const fall=(from,to,values)=>{for(let t=from;t<=to;t+=500)feed(t,{phase:3,altitudeM:2500,...values});};
reset();feed(0);feed(500,{phase:1});fall(1000,5500,{primary:true,verticalSpeedMps:-6});assert.equal(record().descentWarning,null,'the Drogue is still opening');
fall(6000,7000,{primary:true,verticalSpeedMps:-6});assert.equal(record().descentWarning,'slow');
// Both RRC3+ open the Main at 457.2 m, which the board does not report: its own output comes further down.
fall(7500,9500,{primary:true,verticalSpeedMps:-6,altitudeM:457});assert.equal(record().descentWarning,null,'an opened Main is not a slow Drogue');
fall(10000,11000,{primary:true,secondary:true,verticalSpeedMps:-6,altitudeM:304});assert.equal(record().mainTooHigh,false);
// DTEG 6.4.1: the Main stays shut above 457.2 m.
for(const [altitudeM,singleStage,expected] of [[457.2,true,false],[457.3,true,true],[900,false,false]]){
  reset();feed(0,{singleStage});feed(500,{phase:1,singleStage});fall(1000,2000,{primary:true,verticalSpeedMps:-24.8,singleStage});
  feed(2500,{phase:3,primary:true,secondary:true,altitudeM,verticalSpeedMps:-24.8,singleStage});feed(3000,{phase:3,primary:true,secondary:true,altitudeM:100,verticalSpeedMps:-6,singleStage});
  assert.equal(record().mainTooHigh,expected,'Main output at '+altitudeM+' m');
}
reset();feed(0);feed(500,{phase:1});fall(1000,9000,{verticalSpeedMps:-15});assert.equal(record().descentWarning,null);fall(9500,11000,{verticalSpeedMps:-45});assert.equal(record().descentWarning,'fast');

// Countdown and ignition by the app: T+ counts from ignition, and a new countdown clears the record.
reset();feed(0,{st:1});feed(1000,{st:2});feed(1500,{st:2,phase:1});feed(2500,{phase:3,primary:true});near(record().drogue.seconds,1.5);
feed(3000,{st:1,phase:0,primary:true});assert.equal(record(),null);
feed(3500,{st:2,primary:true});feed(4000,{phase:1,primary:true});assert.equal(record().drogue,null,'an output left over from before is not a new one');

// Joined in flight, or a gap in the radio link: no invented times.
reset();feed(0,{phase:3,primary:true,altitudeM:1500});r=record();assert.deepEqual({...r.drogue},{seconds:null,altitudeM:null,approximate:false});assert.equal(r.launchPointKnown,false);assert.equal(r.distanceM,null);
reset();feed(0);feed(100,{phase:1});feed(9000,{phase:3,primary:true,altitudeM:2000});assert.equal(record().drogue.approximate,true);
reset();feed(0);feed(30000,{phase:1});feed(31000,{phase:3,primary:true});assert.equal(record().drogue.seconds,null,'lift-off during a gap has no known time');

// A pyro output stays known after its pulse: through the flight, the landing, a gap and a restart of the board.
const fired=()=>run('getFiredPyroOutputs()');
reset();feed(0);feed(500,{phase:1});feed(1000,{phase:3,outputs:2});feed(1500,{phase:3});assert.equal(fired(),2);
feed(9000,{phase:3,outputs:4});feed(9500,{phase:3});assert.equal(fired(),6);feed(10000,{phase:4});feed(11000,{phase:0});assert.equal(fired(),6);
// The next countdown clears it; what fires during the countdown stays visible in the flight.
feed(12000,{st:1});assert.equal(fired(),0);feed(12500,{st:1,outputs:2});feed(13000,{st:1});feed(13500,{st:2,outputs:1});feed(14000,{st:2,phase:1});assert.equal(fired(),3);
// A test on the ground shows too, and does not survive a lift-off without a countdown, even if that was in a gap.
for(const phase of [1,2]){reset();feed(0,{outputs:2});feed(500);assert.equal(fired(),2);assert.equal(record(),null);feed(9000,{phase});assert.equal(fired(),0);feed(9500,{phase:3,outputs:2});feed(9900,{phase:3});assert.equal(fired(),2);}
run('simEnabled=true');assert.equal(fired(),0,'an output of the board is none of the simulation');run('simEnabled=false');

// Sources never mix, and a stopped simulation leaves nothing.
c.simEnabled=true;assert.equal(record(),null,'a live flight is not shown in the simulation');
const sim=(now,values)=>feed(now,{source:'sim',...values});
sim(0);sim(100,{st:2,phase:0});sim(200,{st:2,phase:1,altitudeM:9});assert.equal(record().peakAltitudeM,9);sim(300);assert.equal(record(),null);c.simEnabled=false;
// Unknown values stay unknown.
reset();feed(0,{position:null});feed(100,{phase:1,altitudeM:null,speedMps:null,position:null});r=record();assert.equal(r.peakAltitudeM,null);assert.equal(r.peakSpeedMps,null);assert.equal(r.peakMach,null);
feed(200,{phase:3,verticalSpeedMps:null,position:null});assert.equal(record().descentMps,null);

// Mach: 308 m/s near burnout above the 894 m high site is the Mach 0.922 of PDR p.40; an unknown speed has none.
const mach=(speed,altitude)=>run('getFlightMach(speed,altitude)',{speed,altitude});
reset();near(mach(340.29,0),1,1e-3);assert.equal(mach(null,0),null);near(mach(299.46,3048+0),299.46/328.4,2e-3);
feed(0,{position:{...pad,altM:894}});near(mach(308,700),.922,2e-3);assert.equal(relayMach(.922),.922);assert.equal(relayMach('x'),null);
c.simEnabled=true;near(mach(340.29,0),1,1e-3);c.simEnabled=false;
feed(100,{phase:1,speedMps:308,altitudeM:700});feed(200,{phase:2,speedMps:200,altitudeM:1500});near(record().peakMach,.922,2e-3);
// What a telemetry sample is read as.
const views=read('scripts/flash7-views.js'),cut=(from,to)=>views.slice(views.indexOf('    function '+from),views.indexOf('    function '+to));
const parachute=read('scripts/ui/shared/scene3d-parachute.js');
vm.runInContext(read('scripts/flash7-core.js').match(/^    function firstFiniteNumber\([\s\S]*?^    \}\n/m)[0]+cut('extractTelemetryGeo(','extractTelemetryLatLon(')+cut('readTelemetryVerticalSpeedMps(','updateDerivedFlightPhase(')+
  parachute.slice(parachute.indexOf('function readEjectionReport('),parachute.indexOf('// Received telemetry (live or replay)')),c);
Object.assign(c,{single:true,isSingleStageMission:()=>c.single,stageTelemetryModeActive:false,stageTelemetryStore:{1:{data:null}},parachuteDeployLatched:false,parachuteDeployChannel:2,
  FLIGHT_PHASE_CODE_NAMES:['PRE_FLIGHT','POWERED_FLIGHT','COASTING','DESCENT','LANDED'],alarm:false,missionAlarmSignalsPrimaryDeployment:()=>c.alarm,missionAlarmSignalsSecondaryDeployment:()=>false});
const sample=(now,phase,data={},motion=data)=>run('recordFlightTelemetry(data,motion,{now:at,st:0,phaseInfo:{phase},altitudeM:10,speedMps:5})',{at:now,phase,data,motion});
reset();sample(0,'PRE_FLIGHT',{gps_fix:1,gps_lat:31,gps_lon:-103});sample(100,'COASTING');c.alarm=true;sample(200,'COASTING');
assert.equal(record().drogue,null,'a coasting notice of the two-stage firmware is no Drogue output');
sample(300,'DESCENT',{deployment_state:2,deployment_flags:8});assert.equal(record().drogue,null,'a failed output is not recorded');
sample(400,'DESCENT',{deployment_state:2,vertical_speed_mps:-20,gps_fix:0,gps_lat:32,gps_lon:-103});assert.ok(record().drogue);assert.equal(record().descentMps,20);near(record().distanceM,0,1e-6);
sample(500,'DESCENT',{deployment_state:3,deployment_flags:64});assert.equal(record().main,null);sample(600,'DESCENT',{deployment_state:3});assert.ok(record().main);
// Boards that only pulse a relay: the second channel is the Main.
reset();c.alarm=false;sample(0,'PRE_FLIGHT');sample(100,'COASTING');c.parachuteDeployLatched=true;sample(200,'DESCENT');assert.ok(record().drogue);assert.equal(record().main,null);
c.parachuteDeployChannel=3;sample(300,'DESCENT');assert.ok(record().main);c.parachuteDeployLatched=false;
// Two stages: stage 1 reports the ejections while the shown stage gives altitude and speed.
reset();Object.assign(c,{single:false,stageTelemetryModeActive:true});sample(0,'PRE_FLIGHT');c.stageTelemetryStore[1].data={deployment_state:2};sample(100,'COASTING',{},{vertical_speed_mps:80});
assert.ok(record().drogue);
for(let t=200;t<=1500;t+=100)sample(t,'DESCENT',{},{vertical_speed_mps:-80});assert.equal(record().descentMps,80);assert.equal(record().descentWarning,null,'two-stage missions have no limits');

// The online viewer gets the same record through the transport schema.
const full={inFlight:true,landed:false,peakAltitudeM:3048,peakSpeedMps:308,peakMach:.922,drogue:{seconds:26.1,altitudeM:3040,approximate:false},main:null,descentMps:24.5,  descentWarning:null,mainTooHigh:false,launchPointKnown:true,distanceM:820,bearingDeg:47,positionOld:false};
const relay=flight=>schema.normalize({version:1,telemetry:{stageId:1,gyro:[0,0,0],flightRecord:flight},recovery:{}}).telemetry.flightRecord;
assert.deepEqual(relay(full),full);assert.equal(relay(undefined),null);assert.equal(relay({...full,descentWarning:'slow'}).descentWarning,'slow');assert.equal(relay({...full,descentWarning:'<b>'}).descentWarning,null);assert.equal(relay({...full,distanceM:'<b>',drogue:{seconds:-5}}).distanceM,null);

// The panel shows it.
const display=read('scripts/ui/desktop/split-display.js'),nodes=[...read('ui/desktop/recovery-summary.html').matchAll(/data-flight-record="(\w+)"/g)].map(m=>{const node={dataset:{flightRecord:m[1]},textContent:'',on:false,classList:{toggle:(name,on)=>{node.on=on;}}};return node;});
const classes=new Set(),root={querySelectorAll:()=>nodes,classList:{toggle:(name,on)=>on?classes.add(name):classes.delete(name)}};
vm.runInContext(display.slice(0,display.indexOf('(function(){')),c);
const show=run('createSplitRecoveryPanel(panel)',{panel:root}),text=key=>nodes.find(node=>node.dataset.flightRecord===key).textContent;
const current=()=>['drogueLimit','mainLimit'].map(key=>nodes.find(node=>node.dataset.flightRecord===key).on);
const limits=vm.runInContext('FLIGHT_RECORD',c);assert.ok(read('ui/desktop/recovery-summary.html').includes(`>Drogue ${limits.drogueMaxMps} m/s<`)&&read('ui/desktop/recovery-summary.html').includes(`>Main ${limits.mainMaxMps} m/s<`),'the shown limits are the checked ones');
show(null,true);assert.deepEqual(current(),[false,false]);assert.deepEqual(['state','altitude','speed','first','second','descent','distance','distanceNote'].map(text),['비행 전','--','--','--','--','--','--','']);
show(full,true);assert.deepEqual(['state','altitude','altitudeNote','speed','speedNote','first','firstNote','second','descent','distance','distanceUnit','distanceNote'].map(text),
  ['비행 중','3,048','10,000 ft','308','Mach 0.92','T+26.1 s','3,040 m','--','24.5','820','m','북동 47°']);
show({...full,descentWarning:'slow'});assert.equal(text('state'),'하강 속도 느림');
{
  const outside=()=>['secondCell','descentCell'].map(key=>nodes.find(node=>node.dataset.flightRecord===key).on),high={...full,mainTooHigh:true,main:{seconds:163.7,altitudeM:599,approximate:false}};
  assert.deepEqual(outside(),[false,true]);assert.equal(relay(high).mainTooHigh,true);assert.equal(relay({...full,mainTooHigh:'<b>'}).mainTooHigh,false);
  show(high,true);assert.equal(text('state'),'Main 출력 고도 높음');assert.deepEqual(outside(),[true,false]);assert.ok(classes.has('is-warning'));
  show({...high,landed:true},true);assert.equal(text('state'),'착륙');assert.deepEqual(outside(),[true,false],'the output stays marked after the landing');assert.equal(classes.size,0);
}
show({...full,descentWarning:'fast',distanceM:1254,bearingDeg:359.8,positionOld:true,drogue:{seconds:null,altitudeM:null,approximate:false},main:{seconds:129.6,altitudeM:450,approximate:true}},true);
assert.ok(classes.has('is-warning'));assert.deepEqual(current(),[false,true],'the Main limit applies');assert.deepEqual(['state','distance','distanceUnit','distanceNote','first','firstNote','second','secondNote'].map(text),['하강 속도 빠름','1.25','km','마지막 위치 · 북 0°','출력됨','','약 T+130 s','약 450 m']);
show({...full,distanceM:null,bearingDeg:null,launchPointKnown:false},false);assert.deepEqual(['distance','distanceNote','firstName','secondName'].map(text),['--','발사 위치 없음','SEPARATION','EJECTION']);assert.equal(nodes.find(node=>node.dataset.flightRecord==='limits').hidden,true);assert.equal(classes.size,0);
// Left the pad: notices about standing at the pad and the ABORT button go by this.
{
 const left=()=>run('hasRocketLeftPad()');reset();
 feed(200000,{altitudeM:62});assert.equal(left(),false,'the height shown on the pad does not count');
 feed(200500,{phase:1,altitudeM:70,speedMps:30});assert.equal(left(),false,'still beside the pad');
 feed(201000,{phase:1,altitudeM:95,speedMps:60});assert.equal(left(),true);
 c.isFlightModeUi=()=>false;assert.equal(left(),false,'a ground burn test has no flight');c.isFlightModeUi=()=>true;
 c.simEnabled=true;assert.equal(left(),false,'a flight of another source does not count');c.simEnabled=false;
 feed(230000,{phase:3,altitudeM:500});feed(290000,{phase:4,altitudeM:60});assert.equal(left(),true,'until the board is reset after the landing');
 feed(300000,{phase:0,altitudeM:60});assert.equal(left(),false);
 reset();for(let t=0;t<20;t++)feed(310000+t*500,{st:t<8?1:2,phase:0,altitudeM:.5});assert.equal(left(),false,'a sequence test on the ground');
}
// The notices themselves: keyed while the rocket stands there, and not shown after it left.
{
 const telemetry=read('scripts/flash7-telemetry.js'),body=telemetry.match(/^    const PAD_NOTICE_KEYS[\s\S]*?^    function announceSequenceStatus\([\s\S]*?^    \}\n/m)[0];
 for(const flying of [false,true]){
  const shown=[],all=new Proxy({t:key=>key,showToast:(text,type,options)=>shown.push([text,options&&options.key]),hasRocketLeftPad:()=>flying,Date:{now:()=>1},suppressIgnitionToastUntil:0,safetyLineSuffix:()=>''},
   {has:(o,k)=>k!=='undefined',get:(o,k)=>k===Symbol.unscopables?undefined:k in o?o[k]:k in globalThis?globalThis[k]:()=>{},set:(o,k,v)=>{o[k]=v;return true;}});
  all.prevStatusCode=1;new Function('scope','with(scope){'+body.replace(/^    const PAD/m,'    var PAD')+';announceSequenceStatus(2);}')(all);
  assert.deepEqual(shown.filter(([text])=>text==='ignitionFiringToast'),flying?[]:[['ignitionFiringToast','pad-firing']]);
 }
 assert.match(telemetry,/ignitionThresholdToast"[^\n]*key:PAD_NOTICE_KEYS\.thrust/);assert.match(telemetry,/if\(!hasRocketLeftPad\(\)\) showToast\(t\("ignitionEndToast"\)/);
 assert.match(telemetry,/if\(!hasRocketLeftPad\(\)\) showToast\(t\("ignitionNoThrustToast"[^\n]*key:PAD_NOTICE_KEYS\.misfire/);
}
console.log('FLASH7 flight record: PASS (peaks, ejection outputs, clock, descent warning, distance, new flights, gaps, sources, two stages, relay schema, panel)');
