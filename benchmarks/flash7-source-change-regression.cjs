/* Board, simulation and replay one after another: nothing of one source may show up in the data of the next. */
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const read=file=>fs.readFileSync(path.join(__dirname,'../scripts',file),'utf8');
const pick=(file,names)=>names.map(name=>{
 const match=read(file).match(new RegExp('^( *)(?:async )?function '+name+'\\([\\s\\S]*?^\\1\\}\\n','m'));assert.ok(match,name+' exists');return match[0];
}).join('');
const plain=value=>JSON.parse(JSON.stringify(value));
const PHASES=['PRE_FLIGHT','POWERED_FLIGHT','COASTING','DESCENT','LANDED'];

// The app's own flight record: a value that the board did not send stays missing when the file is opened again.
function missingValues(){
 const constants=[...['flash7-core.js','flash7-charts-replay.js','flash7-storage.js'].flatMap(file=>[...read(file).matchAll(/^    const REPLAY_BIN_\w+\s*=[^;]*;/gm)].map(m=>m[0]))];
 const c=vm.createContext({DataView,Uint8Array,FLIGHT_PHASE_CODE_NAMES:PHASES,LOADCELL_NOISE_DB_FALLBACK:0,gyroPathState:null,readTelemetryActualSpeedMps:()=>NaN,readRecordedDeploymentState:()=>0});
 vm.runInContext([...new Set(constants)].join('')+pick('flash7-core.js',['firstFiniteNumber','optionalNumber'])+pick('flash7-storage.js',['compactAppDataSample','clampInt','buildAppDataRecordV6'])+
  pick('flash7-charts-replay.js',['replayCrc16Ccitt','decodeReplayV2Sample','decodeReplayV3Sample','decodeReplayGpsPhaseSample','decodeReplayV4OrV6Sample'])+
  'globalThis.again=(data,edit)=>{const r=buildAppDataRecordV6(compactAppDataSample(data,"SER","local",1700000000000),1),dv=new DataView(r.buffer);if(edit)edit(dv);return {time:dv.getUint32(8,true),...decodeReplayV4OrV6Sample(dv,16,0,6)};};',c);
 const none={ut:5000,p:.1013,alt_m:3,gps_lat:null,gps_lon:null,gps_alt:null,gps_age_ms:4294967295,gps_fix:0,gps_seen:1,fl_rssi_dbm:-127,fl_rssi_age_ms:4294967295};
 const lost=c.again(none);assert.deepEqual([lost.gps_lat,lost.gps_lon,lost.gps_alt,lost.gps_fix,lost.gps_seen,lost.fl_rssi_dbm,lost.fl_rssi_age_ms],[null,null,null,0,1,null,null]);
 const fixed=c.again({...none,gps_lat:34.5,gps_lon:0,gps_alt:0,gps_age_ms:0,gps_fix:1,fl_rssi_dbm:-90,fl_rssi_age_ms:0});
 assert.deepEqual([fixed.gps_lat,fixed.gps_lon,fixed.gps_alt,fixed.gps_age_ms,fixed.fl_rssi_dbm,fixed.fl_rssi_age_ms],[34.5,0,0,0,-90,0],'a real zero stays zero');
 const old=c.again(none,dv=>{for(const at of [52,56,60])dv.setInt32(16+at,0,true);});
 assert.deepEqual([old.gps_lat,old.gps_lon,old.gps_alt],[null,null,null],'files of earlier versions hold 0, 0 for no position');
 assert.equal(c.again({...none,ut:null}).time,1700000000000%4294967296,'without a board time the time of arrival counts');
}

const reportContext=()=>{
 const c=vm.createContext({source:'live',FLIGHT_PHASE_CODE_NAMES:PHASES});
 vm.runInContext('function flightRecordSource(){return source;}'+pick('flash7-report.js',['flightPhaseCodeFromExportRow','splitRecordedFlights','selectRowsOfSource','selectReportFlight','selectFlightRecordWindow']),c);
 return c;
};
// [number of rows, sequence state, flight phase]
const rowsOf=(source,name,parts)=>parts.flatMap(([count,st,flight_phase_code])=>Array.from({length:count},()=>({source,name,st,td:0,flight_phase_code})));
const counted=[[20,0,0],[10,1,0],[2,2,0],[20,3,1],[20,3,2],[50,3,3],[10,3,4]],wired=[[20,0,0],[20,0,1],[20,0,2],[50,0,3],[9,0,4]],sequenceTest=[[20,0,0],[10,1,0],[2,2,0],[30,3,0],[20,0,0]];
function newestFlight(){
 const c=reportContext(),chosen=(rows,source='live')=>{
  c.source=source;rows.forEach((row,index)=>Object.assign(row,{elapsed:index*100,time:new Date(index*100).toISOString()}));
  const {rows:own,flightCount}=c.selectReportFlight(rows),flight=c.selectFlightRecordWindow(own),names=new Set(flight.rows.map(row=>row.name));
  assert.equal(names.size,flight.rows.length?1:0,'one flight only');return [[...names][0],flightCount,flight.landed,flight.rows.length];
 };
 const A=()=>rowsOf('live','A',counted),sim=()=>rowsOf('sim','SIM',counted);
 assert.deepEqual(chosen(A()),['A',1,true,91]);
 assert.deepEqual(chosen([...sim(),...A()]),['A',1,true,91],'the flight after a simulation');
 assert.deepEqual([chosen([...A(),...sim()])[0],chosen([...A(),...sim()],'sim')[0]],['A','SIM'],'the source in use');
 assert.equal(chosen([...sim(),...rowsOf('live','L',[[30,0,0]])])[0],'SIM','a simulation can still be saved after it was stopped');
 assert.deepEqual(chosen([...rowsOf('live','TEST',sequenceTest),...A()]),['A',2,true,91],'a sequence test before the flight');
 assert.deepEqual(chosen([...rowsOf('live','TEST',sequenceTest),...rowsOf('live','W',wired)]),['W',2,true,91],'ignition by wire after a sequence test');
 assert.deepEqual(chosen([...rowsOf('live','V',wired),...rowsOf('live','W',wired)]),['W',2,true,91]);
 assert.deepEqual(chosen([...A(),...rowsOf('live','STOPPED',[[20,0,0],[10,1,0],[20,0,0]])]),['A',1,true,91],'a countdown that was stopped is no flight');
 assert.deepEqual(chosen([...rowsOf('live','A',counted.slice(0,5)),...rowsOf('live','A',[[20,3,3],[5,0,0],[30,0,1],[30,0,3],[5,0,4]])]),['A',1,true,126],'a board that restarts in the air');
 assert.deepEqual(chosen([...rowsOf(undefined,'FIRST',counted),...rowsOf(undefined,'LAST',counted)],'replay').slice(0,2),['LAST',2],'a recording with two flights');
 // ARM was released without a flight: the rows stay as they are, and the switch is the launch as before.
 const arm=rowsOf('live','ARM',[[20,0,0]]);arm.forEach((row,index)=>{row.sp=index<10?1:0;});assert.deepEqual(chosen(arm),['ARM',0,false,10]);
 assert.deepEqual(plain(c.selectRowsOfSource([{source:'sim',n:1},{source:'live',n:2}],'live')),[{source:'live',n:2}]);
}

// Over the radio the ejections are in the part of the vehicle, and an alarm goes into one row.
function radioRow(){
 const c=vm.createContext({stageTelemetryModeActive:true,stageTelemetryStore:{1:{data:{deployment_state:3,deployment_flags:32,flight_phase_code:3}}},flightRecordSource:()=>'live',readBatteryVoltage:()=>null,readLinkRssiDbm:()=>null});
 vm.runInContext(pick('flash7-core.js',['optionalNumber'])+pick('ui/shared/scene3d-parachute.js',['getEjectionTelemetry'])+'let missionAlarmsForNextRow=[{seq:4,title:"a"}];'+pick('flash7-telemetry.js',['optionalFlag','buildTelemetryExportRow']),c);
 const row=data=>plain(c.buildTelemetryExportRow(data,c.stageTelemetryModeActive?c.stageTelemetryStore[1].data:data,{sensors:{},switches:{},sequence:{},flight:{},telemetryGeo:null})),ground={deployment_state:0,deployment_flags:0,flight_phase_code:0};
 const first=row(ground);assert.deepEqual([first.source,first.deployment_state,first.deployment_flags,first.flight_phase_code,first.mission_alarm_events],['live',3,32,3,[{seq:4,title:'a'}]]);
 assert.deepEqual(row(ground).mission_alarm_events,[]);
 c.stageTelemetryModeActive=false;assert.deepEqual([row(ground).deployment_state,row(ground).flight_phase_code],[0,0]);
 assert.match(pick('flash7-telemetry.js',['handleMissionAlarmTelemetry']),/if\(!isReplaySample\) missionAlarmsForNextRow\.push\(/);
}

// Each change of the source starts with empty vehicle data; the end of a replay also clears its trajectory and rows.
function sourceChange(){
 const calls=[],note=name=>()=>{calls.push(name);};
 const c=vm.createContext({DATA_SOURCE_LIVE:'live',DATA_SOURCE_REPLAY:'replay',replayState:{lastIndex:600},currentSt:0,lockoutLatched:false,sequenceActive:false,...Object.fromEntries(['clearBoardReadings','resetStageTelemetry','prepareReplayMissionRuntime','resetReplayBuffers','updateInspectionAccess','setButtonsFromState','updateControlAccessUI','evaluateRuntimeAlarms'].map(name=>[name,note(name)]))});
 vm.runInContext('let activeDataSource="live",isReplayDataSourceActive=false;'+pick('flash7-charts-replay.js',['setActiveDataSource']),c);
 c.setActiveDataSource('live');assert.deepEqual(calls,[],'no change');
 c.setActiveDataSource('replay');assert.ok(calls.includes('resetStageTelemetry') && !calls.includes('resetReplayBuffers'));
 calls.length=0;c.setActiveDataSource('live');assert.ok(calls.includes('resetStageTelemetry') && calls.includes('resetReplayBuffers'));assert.equal(c.replayState.lastIndex,-1);
 assert.match(pick('flash7-shell.js',['setSimEnabled']),/if\(wasEnabled !== simEnabled\)\{\s*resetStageTelemetry\(\);\s*resetQuickFlightMetricsState\(\);/);
 const store=vm.createContext({});vm.runInContext(pick('flash7-core.js',['createStageTelemetryState'])+'const stageTelemetryStore={1:createStageTelemetryState(1),2:createStageTelemetryState(2)};'+pick('flash7-core.js',['resetStageTelemetry'])+
  'Object.assign(stageTelemetryStore[1],{data:{battery_v:8.1,actual_speed_mps:6.1},rxSeq:900,connected:true});resetStageTelemetry();globalThis.after=stageTelemetryStore;',store);
 assert.deepEqual([store.after[1].data,store.after[1].rxSeq,store.after[1].connected,store.after[2].stageId],[null,0,false,2]);
}

// The simulation reports a GPS position without a GPS time; the clock on the screen then follows the computer.
function gpsClock(){
 const c=vm.createContext({GPS_CLOCK_DAY_MS:86400000});vm.runInContext(pick('flash7-core.js',['optionalNumber'])+'let gpsClockUtcMs=NaN,gpsClockReceivedAtMs=0;'+pick('flash7-views.js',['syncGpsClockFromTelemetry'])+'globalThis.time=data=>{syncGpsClockFromTelemetry(data);return gpsClockUtcMs;};',c);
 assert.ok(Number.isNaN(c.time({gps_fix:1,gps_time_valid:1})));assert.equal(c.time({gps_fix:1,gps_time_valid:1,gps_utc_ms:0}),0);assert.equal(c.time({gps_fix:1,gps_time_valid:1,gps_utc_ms:3600000}),3600000);
 assert.ok(Number.isNaN(c.time({gps_fix:1,gps_time_valid:0,gps_utc_ms:5})));
}

// The report of a saved motor test takes the ignition from its own rows, not from the last test of the board.
function motorTestAgain(){
 const constants=['flash7-core.js','flash7-telemetry.js'].flatMap(file=>[...read(file).matchAll(/^    const IGN_\w+\s*=\s*[^;]*;/gm)].map(match=>match[0]));
 const c=vm.createContext({source:'replay',addLogLine:()=>assert.fail('a report writes no log'),showToast:()=>assert.fail('a report shows no notice'),t:key=>key,hasRocketLeftPad:()=>false,applyIgnitionChartWindow:()=>assert.fail('a report leaves the charts'),
  roundFixedNumber:(value,digits)=>value==null?null:Number(Number(value).toFixed(digits))});
 vm.runInContext(constants.join('')+'let prevStForIgn=3,lastBurnSeconds=9,firstSampleMs=5000;function flightRecordSource(){return source;}'+pick('flash7-core.js',['createIgnitionAnalysis'])+'let ignitionAnalysis=createIgnitionAnalysis(70000);ignitionAnalysis.source="live";'+
  pick('flash7-telemetry.js',['updateIgnitionAnalysisFromTelemetry','analyzeRecordedIgnition'])+pick('flash7-report.js',['readReportIgnitionWindow'])+'globalThis.shown=()=>[ignitionAnalysis.source,ignitionAnalysis.ignStartMs,prevStForIgn,lastBurnSeconds];globalThis.show=next=>{ignitionAnalysis=next;};',c);
 // Ignition command at 3.0 s, pressure from 3.1 s to 6.1 s, thrust from 3.2 s to 6.0 s.
 const rows=Array.from({length:500},(_,index)=>{const ms=index*20;return {elapsed:ms,st:ms<3000?1:ms<4000?2:3,t:ms>=3200 && ms<=6000?25:.02,p:ms>=3100 && ms<=6100?3.2:.1};});
 const before=plain(c.shown()),own=c.readReportIgnitionWindow({usingReplay:true,rows,digits:3}),inside=rows.filter(row=>own.contains(row));
 assert.deepEqual([own.found,own.delaySec,own.durationSec],[true,.2,2.8]);assert.ok(inside[0].elapsed<3100 && inside.at(-1).elapsed>6100 && inside.length<rows.length);assert.deepEqual(plain(c.shown()),before,'the screen keeps its test');
 // The delay that the board measured itself wins, as in the first report.
 assert.equal(c.readReportIgnitionWindow({usingReplay:true,digits:3,rows:rows.map(row=>inside.includes(row)?{...row,ignition_delay_ms:160,ignition_delay_valid:1}:row)}).delaySec,.16);
 const thrustOnly=rows.map(({elapsed,t})=>({elapsed,t})),whole=c.readReportIgnitionWindow({usingReplay:true,rows:thrustOnly,digits:3});assert.ok(whole.found && thrustOnly.every(row=>whole.contains(row)),'without a detected ignition the whole recording counts');
 // Live rows count from the first sample of the page.
 c.show({windowStartMs:6000,windowEndMs:8000,thresholdMs:6100,lastAboveMs:7900,delaySec:.1,durationSec:1.8});const live=c.readReportIgnitionWindow({usingReplay:false,rows,digits:3});
 assert.deepEqual(rows.filter(row=>live.contains(row)).map(row=>row.elapsed).filter((_,index,list)=>index===0||index===list.length-1),[1000,3000]);
 c.show({windowStartMs:null,windowEndMs:null,thresholdMs:null,lastAboveMs:null,delaySec:null,durationSec:null});assert.ok(!c.readReportIgnitionWindow({usingReplay:false,rows,digits:3}).found);

 // A saved workbook: the RAW sheet has neither the log nor the delay.
 const sheets={event:[['시간_ISO','태그','메시지'],['2027-01-02','IGN','점화']],ign_summary:[['시간_ISO','점화_지연_s'],['x','0.16']]};
 const r=vm.createContext({replaySelectSheetPath:(_entries,name)=>name,replayZipText:(_entries,name)=>name,replayReadSheetRows:name=>sheets[name]});vm.runInContext(pick('flash7-charts-replay.js',['replayNormalizeHeader','replayFindHeaderIndex','replayToNumber','replayRestoreMotorTest']),r);
 const samples=[0,1,1,0].map(report_ignition_window=>({sample:{report_ignition_window}}));r.replayRestoreMotorTest({}, [], samples);
 assert.deepEqual(plain(samples[0].sample.report_log),[['2027-01-02','IGN','점화']]);assert.deepEqual(samples.map(({sample})=>sample.ignition_delay_ms),[undefined,160,160,undefined]);
 const flight=[{sample:{}}];r.replayRestoreMotorTest({}, [], flight);assert.deepEqual(plain(flight),[{sample:{}}]);
}

missingValues();newestFlight();radioRow();sourceChange();gpsClock();motorTestAgain();
console.log('source change regression: PASS');
