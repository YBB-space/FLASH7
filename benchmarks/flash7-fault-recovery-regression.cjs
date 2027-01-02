/* What the app does when a board starts again, a link or a command fails, attitude data ends or a recording is damaged.
 * Every command here goes to a stub. */
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const read=file=>fs.readFileSync(path.join(__dirname,'../scripts',file),'utf8');
const pick=(file,names)=>names.map(name=>{
 const match=read(file).match(new RegExp('^    (?:async )?function '+name+'\\([\\s\\S]*?^    \\}\\n','m'));assert.ok(match,name+' exists');return match[0];
}).join('');
const plain=value=>JSON.parse(JSON.stringify(value));
const constant=(file,name)=>{const match=read(file).match(new RegExp('^    const '+name+' = [^;]+;','m'));assert.ok(match,name+' exists');return match[0];};

// A ground or vehicle board that starts again counts its packets from one.
function packetNumbers(){
 const c=vm.createContext({});
 vm.runInContext(constant('flash7-shell.js','STAGE_COUNTER_RESTART_SAMPLES')+constant('flash7-shell.js','STAGE_COUNTER_RESTART_MS')+pick('flash7-shell.js',['isStageCounterRestarted']),c);
 const feed=(rows,boot=0)=>{const state={rxAcceptedAt:1000,rxLowSeq:0,rxLowCount:0,bootSession:boot};return rows.map(([seq,now,session=0])=>c.isStageCounterRestarted(state,seq,session,now));};
 assert.deepEqual(feed([[5,1900],[6,1950],[7,2000]]),[false,false,true],'three rising numbers in a row after a second of nothing else');
 assert.deepEqual(feed([[5,1100],[6,1200],[7,1300]]),[false,false,false],'not within the first second');
 assert.deepEqual(feed([[900,3000],[900,3050],[900,3100],[899,3150],[898,3200]]),[false,false,false,false,false],'copies of old packets are no restart');
 assert.deepEqual(feed([[5,1050,8]],7),[true],'another boot number says it at once');assert.deepEqual(feed([[5,1050,7]],7),[false]);
 const record=pick('flash7-shell.js',['recordStageTelemetrySample']);
 assert.match(record,/state\.rxAcceptedAt = Date\.now\(\);\s*state\.rxLowSeq = 0;\s*state\.rxLowCount = 0;/,'an accepted packet ends the count');
 assert.match(record,/Number\(uptimeMs\) \+ boardClock\.offsetMs/,'the stage charts share the recorded time');
}

// Alarms are numbered from one after every start of the board.
function alarmNumbers(){
 const c=vm.createContext({missionAlarmBoardRuns:{},normalizeFlashLinkRole:v=>v==='ground'?'ground':'avionics',resolveTelemetryStageId:s=>s.stage_node_id});
 vm.runInContext(pick('flash7-telemetry.js',['countMissionAlarmBoardRun']),c);
 const run=(data,stage=1)=>c.countMissionAlarmBoardRun(data,stage);
 assert.deepEqual([run({boot_session:7}),run({}),run({boot_session:7}),run({boot_session:8}),run({boot_session:8}),run({boot_session:3},2)],[0,0,0,1,1,0],'each start is a new run, for each stage');
 assert.equal(run({flash_link_role:'ground',boot_session:99}),1,'the boot number of the ground board says nothing about the vehicle');
 assert.equal(run({flash_link_role:'ground',boot_session:99,stage_telemetry:[{stage_node_id:1,boot_session:9}]}),2);
 assert.match(read('flash7-telemetry.js'),/isReplaySample \? timestampMs : boardRun/);
}

// Only the current WebSocket may change the connection state.
function oneWebSocket(){
 const made=[],seen=[];
 class WebSocket{constructor(url){this.url=url;this.readyState=0;made.push(this);}close(){this.readyState=2;}}
 WebSocket.CONNECTING=0;WebSocket.OPEN=1;WebSocket.CLOSED=3;
 const note=name=>(...args)=>{seen.push([name,...args].join(' '));},store=vm.createContext({WebSocket,wsSocket:null,wsConnected:false,wsBaseCandidateIndex:0,wsEverConnected:false,wsConnectStartedMs:0,wsLastOpenAttemptMs:0,wsLastMsgMs:0,wsRetryMs:0,
  wsBootOpenBeaconSent:false,wsBootErrorBeaconSent:false,isReplayDataSourceActive:false,serialEnabled:false,t:key=>key,getWsUrl:()=>'ws://board/ws',getWsTarget:()=>({base:'',count:3}),decodeFlash7ProtocolFrame:o=>o});
 for(const name of ['addWsLog','scheduleWsReconnect','setApiBaseOverride','bootBeacon','setAlarmActive','syncDaqSequencePyroChannelToBoard','onIncomingSample','reportSilentException'])store[name]=note(name);
 vm.runInContext(pick('flash7-transport.js',['useNextWsTarget','openWebSocket','closeWsSocketSafe'])+'open=openWebSocket;end=closeWsSocketSafe;next=useNextWsTarget;',store);
 store.open();const first=made[0];first.readyState=1;first.onopen();assert.equal(store.wsConnected,true);
 store.end(4001,'stale');store.open();assert.equal(made.length,2);const second=made[1];second.readyState=1;second.onopen();
 const before=seen.length,index=store.wsBaseCandidateIndex;
 first.onclose({code:4001,reason:''});first.onerror();first.onopen();first.onmessage({data:'{}'});
 assert.equal(store.wsSocket,second,'the late end of the first socket leaves the second one alone');
 assert.deepEqual([store.wsConnected,seen.length,store.wsBaseCandidateIndex],[true,before,index]);
 second.onclose({code:1006,reason:''});assert.equal(store.wsConnected,false);assert.equal(store.wsBaseCandidateIndex,(index+1)%3,'the next try uses the next address');
 store.next(1);assert.equal(store.wsBaseCandidateIndex,(index+1)%3);
 const alive=pick('flash7-transport.js',['ensureWsAlive']);
 for(const code of [4001,4002])assert.match(alive,new RegExp('closeWsSocketSafe\\('+code+', "[^"]+"\\);\\s*useNextWsTarget\\('),'a timeout goes to the next address itself');
}

// The screen says that a command worked only after it did.
async function commandResults(){
 const make=(result,extra={})=>{
  const toasts=[],logs=[],sent=[];
  const c=vm.createContext({Date,uiSettings:{countdownSec:10,ignDurationMs:1000,thrustUnit:'kgf'},suppressCountdownToastUntil:0,toasts,logs,sent,
   t:(key,p)=>key+(p&&p.from!=null?' '+p.from+'>'+p.to:'')+(p&&p.reason?' '+p.reason:''),safetyLineSuffix:()=>'',noticeReason:r=>'why '+r,
   showToast:(text,kind)=>toasts.push([text,kind]),addLogLine:(text,tag)=>logs.push(tag),saveSettings(){},applySettingsToUI(){},acknowledgeWelcomeMissionLocalSave:()=>false,
   userWaitingLocal:false,lockoutLatched:false,localTplusActive:false,sequenceActive:true,currentSt:1,buttons:0,getCountdownDurationMs:()=>10000,setButtonsFromState:()=>{c.buttons++;},
   simEnabled:false,serialEnabled:false,serialConnected:false,
   sendCommand:async command=>{sent.push(command.http);return result||{};},...extra});
  vm.runInContext(pick('flash7-command.js',['wasRefusalExplained','sendAnsweredCommand','sendCommandAwaitingAnswer'])+pick('flash7-interactions.js',['startBoardCountdown','prepareBoardCountdown'])+
   pick('flash7-bootstrap.js',['reportBoardSettingNotSaved','saveBoardTime','saveBoardSwitch'])+pick('ui/mobile/layout.js',['pauseSequenceFromMobileCard']),c);return c;
 };
 const start=async result=>{const c=make(result);await c.startBoardCountdown();assert.deepEqual(c.sent,['/countdown_start'],'sent once');return plain([c.toasts,c.logs]);};
 assert.deepEqual(await start({ok:true}),[[['countdownRequestedToast','ignite']],['CMD']]);
 assert.deepEqual(await start({ok:false,httpResult:{status:0,reason:'HTTP_TIMEOUT'}}),[[['countdownStartFailedToast','error']],['ERR']]);
 assert.deepEqual(await start({ok:false,httpResult:{status:409,reason:'BUSY'}}),[[['countdownStartRefusedToast why BUSY','error']],['ERR']]);
 assert.deepEqual(await start({ok:false,reason:'LOCKOUT'}),[[],['ERR']],'sendCommand has explained a lockout itself');
 assert.deepEqual((await start(undefined))[0],[['countdownStartFailedToast','error']]);
 const save=async(result,extra)=>{const c=make(result,extra);await c.saveBoardTime('countdownSec',15,{http:'/set?cd_ms=15000'},'countdownChangedToast');return[c.uiSettings.countdownSec,plain(c.toasts),c.sent.length];};
 assert.deepEqual(await save({ok:true}),[15,[['countdownChangedToast 10>15','notice']],1]);
 assert.deepEqual(await save({ok:false}),[10,[['boardSettingNotSavedToast','error']],1],'a time that the board did not get is not kept');
 assert.deepEqual(await save({ok:false},{acknowledgeWelcomeMissionLocalSave:()=>true}),[15,[],0],'the start screen stores it in the app only');
 const c=make({ok:false});c.sendCommand=async()=>{c.uiSettings.countdownSec=20;return{ok:false};};await c.saveBoardTime('countdownSec',15,{http:'/x'},'k');assert.equal(c.uiSettings.countdownSec,20,'a value that the board reported meanwhile stays');
 // Switches of the board: RelaySafe, roll control and mute.
 const turn=async(result,on,extra)=>{const c=make(result,extra),toggle={checked:on,disabled:false};c.uiSettings.relaySafe=!on;
  const done=c.saveBoardSwitch(toggle,'relaySafe',v=>({http:'/set?rs='+v}),v=>c.toasts.push([v?'on':'off','info']));const locked=toggle.disabled;await done;
  return[c.uiSettings.relaySafe,toggle.checked,locked,toggle.disabled,plain(c.sent),plain(c.toasts)];};
 const lostToast=[['boardSettingNotSavedToast','error']];
 assert.deepEqual(await turn({ok:true},true),[true,true,true,false,['/set?rs=1'],[['on','info']]]);assert.deepEqual(await turn({ok:true},false),[false,false,true,false,['/set?rs=0'],[['off','info']]]);
 assert.deepEqual(await turn({ok:false},true),[false,false,true,false,['/set?rs=1'],lostToast],'the switch goes back');assert.deepEqual(await turn({ok:false},false),[true,true,true,false,['/set?rs=0'],lostToast]);
 assert.deepEqual(await turn({ok:false,reason:'LOCKOUT'},true),[false,false,true,false,['/set?rs=1'],[]]);
 assert.deepEqual(await turn({ok:false},true,{acknowledgeWelcomeMissionLocalSave:()=>true}),[true,true,false,false,[],[]],'the start screen stores it in the app only');
 const boot=read('flash7-bootstrap.js');for(const [toggle,key] of [['relaySafeToggle','relaySafe'],['muteModeToggle','muteMode'],['rollControlToggle','rollControl']])assert.ok(boot.includes('saveBoardSwitch(el.'+toggle+', "'+key+'"'),key+' waits for the board');
 // Pause on the phone.
 const pause=async(result,extra)=>{const c=make(result,extra);await c.pauseSequenceFromMobileCard();return[c.userWaitingLocal,plain(c.toasts),c.sent.length];};
 assert.deepEqual(await pause({ok:true}),[true,[['pauseRequestedToast','info']],1]);
 assert.deepEqual(await pause({ok:false}),[false,[['pauseFailedToast','error']],1],'a countdown that may still run is not shown as waiting');
 assert.deepEqual(await pause({ok:false},{userWaitingLocal:true}),[true,[['pauseFailedToast','error']],1]);
 assert.equal((await pause({ok:true},{currentSt:3}))[2],0,'nothing is sent after the launch');
 // The window before the long press.
 const prepare=async(result,waiting=true)=>{const c=make(result,{userWaitingLocal:waiting});await c.prepareBoardCountdown();return plain([c.toasts,c.sent]);};
 assert.deepEqual(await prepare({ok:true}),[[['preSequenceToast','warn']],['/precount?uw=1&cd=10000']]);
 assert.deepEqual((await prepare({ok:false}))[0],[['precountFailedToast','error']]);assert.deepEqual((await prepare({ok:false},false))[0],[],'a closed window needs no advice');
}

// Over USB the board answers on a line of its own: a refusal must not look like a start.
async function boardAnswers(){
 const run=async(body,{reply,sent={ok:true,serialOk:true},usb=true,sim=false}={})=>{
  const toasts=[],notes=[],c=vm.createContext({serialAckWaiters:[],serialEnabled:usb,serialConnected:usb,simEnabled:sim,toasts,notes,reportSilentException(){},setTimeout:f=>setImmediate(f),clearTimeout:clearImmediate,
   suppressCountdownToastUntil:0,t:(key,p)=>key+(p&&p.reason?' '+p.reason:''),safetyLineSuffix:()=>'',noticeReason:r=>'why '+r,addLogLine(){},showToast:(text,kind)=>toasts.push([text.split('\n')[0],kind])});
  vm.runInContext(pick('flash7-transport.js',['removeSerialAckWaiter','settleSerialAckWaiter','cancelSerialAckWaiter','createSerialAckWaiter','dispatchSerialAck'])+
   pick('flash7-command.js',['wasRefusalExplained','sendAnsweredCommand','sendCommandAwaitingAnswer'])+pick('flash7-interactions.js',['startBoardCountdown']),c);
  c.sendCommand=async()=>{if(reply)Promise.resolve().then(()=>c.dispatchSerialAck(...reply));return sent;};
  const result=await vm.runInContext(body,c);assert.equal(c.serialAckWaiters.length,0,'no waiter outlives its command');return[result&&[result.ok,result.refused,result.reason],plain(toasts)];
 };
 const standby="sendAnsweredCommand({http:'/mission_standby',ser:'/mission_standby'},'MISSION_STANDBY',true)";
 assert.deepEqual((await run(standby,{reply:['err','MISSION_STANDBY ARM_RELEASED_SAFE_MODE']}))[0],[false,true,'MISSION_STANDBY ARM_RELEASED_SAFE_MODE']);
 assert.deepEqual((await run(standby,{reply:['ack','MISSION_STANDBY ignition=wired launch_gate=arm+motion']}))[0],[true,false,'']);
 assert.deepEqual((await run(standby,{reply:['err','PYRO BAD_ARGUMENT']}))[0],[true,false,''],'the error of another command is no refusal');
 assert.deepEqual((await run(standby))[0],[true,false,''],'without an answer it only counts as sent');
 assert.deepEqual((await run(standby,{usb:false,sent:{ok:false,httpResult:{status:409,reason:'ARM_RELEASED_SAFE_MODE'}}}))[0],[false,true,'ARM_RELEASED_SAFE_MODE'],'over Wi-Fi the reason comes with the reply');
 assert.deepEqual((await run(standby,{sim:true,sent:{ok:true,reason:'SIM'}}))[0],[true,false,'SIM']);
 const start='startBoardCountdown()';
 assert.deepEqual((await run(start,{reply:['err','COUNTDOWN SAFETY_MODE']}))[1],[['countdownStartRefusedToast why COUNTDOWN SAFETY_MODE','error']]);
 assert.deepEqual((await run(start,{reply:['ack','COUNTDOWN_STARTED']}))[1],[['countdownRequestedToast','ignite']]);
 const views=read('flash7-views.js');
 for(const name of ['MISSION_STANDBY','MISSION_FORCE_TIMED'])assert.ok(views.includes('"'+name+'", true)'),name+' waits for the answer of the board');
}

// A board stays connected while the simulation or a replay runs. Neither may change the other.
async function separateSources(){
 const telemetry=read('flash7-telemetry.js');
 assert.match(telemetry,/else if\(isReplaySample \|\| \(simEnabled && !src\.startsWith\("SIM"\)\)\)\{[^}]*return;/,'samples of the board stay out of the simulation');
 assert.match(telemetry,/if\(!isReplaySample\) abortCountdownOnIgniterLoss\(/,'an old countdown sends no stop command');
 const poll=async change=>{const taken=[],c=vm.createContext({Date,isReplayDataSourceActive:false,simEnabled:false,serialEnabled:false,wsConnected:false,wsLastMsgMs:0,WS_FRESH_MS:1800,isUpdating:false,updateDataStartedMs:0,
   UPDATE_DATA_GUARD_TIMEOUT_MS:5500,UPDATE_DATA_SOFT_TIMEOUT_MS:1400,onIncomingSample:(_data,src)=>taken.push(src)});
  c.fetchJsonWithFallback=async()=>{Object.assign(c,change);return{};};vm.runInContext(pick('flash7-polling.js',['updateData']),c);await c.updateData();assert.equal(c.isUpdating,false);return taken;};
 assert.deepEqual(await poll({}),['WIFI']);for(const key of ['simEnabled','serialEnabled','isReplayDataSourceActive'])assert.deepEqual(await poll({[key]:true}),[],'a late answer is dropped after '+key);
 const c=vm.createContext({simEnabled:true,toasts:[],showToast:text=>c.toasts.push(text)});
 vm.runInContext(pick('flash7-command.js',['refuseInSimulation'])+pick('flash7-hardware.js',['sendGyroZeroCommand','sendCalibrationCommand']),c);
 assert.deepEqual([(await c.sendGyroZeroCommand('/x')).reason,(await c.sendCalibrationCommand('/x','X')).reason],['SIM','SIM'],'a simulation calibrates no board');
 assert.equal(c.refuseInSimulation('미션 저장'),true);assert.equal(c.toasts.length,1);c.simEnabled=false;assert.equal(c.refuseInSimulation('미션 저장'),false);assert.equal(c.toasts.length,1);
 assert.match(pick('flash7-mission.js',['saveMissionProfileToBoard']),/^[^\n]*\n\s*if\(refuseInSimulation\(/);assert.match(pick('flash7-views.js',['changeFlashLinkBinding']),/refuseInSimulation\(/);
 // Recorded flights are fed to a board on USB only for missions that do not fire ejection charges.
 const lines=[],f=vm.createContext({serialConnected:true,serialTxEnabled:true,single:true,isSingleStageMission:()=>f.single,serialWriteLine:async line=>{lines.push(line);return true;}});
 vm.runInContext(pick('flash7-transport.js',['canFeedReplayToBoard','sendBoardMissionSimControl']),f);
 assert.equal(await f.sendBoardMissionSimControl(true),false);assert.deepEqual(lines,[]);f.single=false;assert.equal(await f.sendBoardMissionSimControl(true),true);assert.deepEqual(lines,['/mission_sim?on=1']);
 assert.match(pick('flash7-transport.js',['sendBoardMissionSimSample']),/if\(!canFeedReplayToBoard\(\)\) return false;/);
 // Mission actions run by the app reach the simulated board only, also those still waiting when a replay starts.
 const acts=(simEnabled,isReplay)=>{const sent=[],m=vm.createContext({simEnabled,replayMissionRuntime:{},normalizePyroChannel:v=>v,mapServoUiToHwChannel:v=>v,clampServoAngle:v=>v,setServoUiAngle(){},playTone(){},setTimeout(){},
   SERVO_CHANNELS:[1,2,3,4,5],addLogLine(){},sendCommand:cmd=>sent.push(cmd.http)});vm.runInContext(pick('flash7-charts-replay.js',['replayMissionExecuteAction']),m);
  for(const type of ['servo','pyro','buzzer','find_buzzer','notone'])m.replayMissionExecuteAction({blockIndex:0,isReplay,then:{type,channel:2,angle:90}});return sent.length;};
 assert.deepEqual([acts(true,false),acts(true,true),acts(false,false),acts(false,true)],[5,0,0,0]);
 // These requests do not pass sendCommand, so each asks for itself before it writes to the board.
 assert.match(pick('flash7-storage.js',['resetSpiFlashStorage']),/^[^\n]*\n\s*if\(refuseStorageReset\(\)\) return false;/);assert.match(pick('flash7-storage.js',['refuseStorageReset']),/refuseInSimulation\([^)]*\) \|\| refuseCommand\("\/storage\/spi_flash\/init"\)/);
 assert.match(pick('flash7-hardware.js',['runIntelligentCalibration']),/^[^\n]*\n\s*if\(refuseCommand\("\/baro_reference"\)\) return;/);assert.match(pick('flash7-bootstrap.js',['executeGyroZero']),/^[^\n]*\n[^\n]*refuseCommand\("\/gyro_zero"\)\) return;/);
 // A download that stops early is no finished download. In flight none starts, and one that runs then stops.
 const load=async(size,{refused=false,path='http',startsAt=Infinity}={})=>{const files=[],kinds=[],stream=[],reads=[];let committed=refused;
  const d=vm.createContext({TextDecoder,Response,document:{getElementById:()=>null},isFlashLinkGroundModeSelected:()=>path==='radio',canUseSerialForSpiFlash:()=>path!=='http',setSerialStreamState:async on=>(stream.push(on),true),delay:async()=>{},
   getCommandRefusal:()=>committed?'download':'',refuseCommand:()=>committed,normalizeStorageStageNode:()=>0,latestAvionicsStorageInfo:{},latestAvionicsStorageByStage:{},buildSpiFlashBinHeader:()=>new Uint8Array(80),updateStorageDownloadProgress(){},
   fetchSpiFlashStatusViaSerial:async()=>({}),requestStorageHttp:async(_path,_ms,read)=>{reads.push('http');const parts=Math.ceil(size/100);let i=0;const body=new ReadableStream({pull(c){if(i>=startsAt)committed=true;if(i++<parts)c.enqueue(new Uint8Array(100));else c.close();}},{highWaterMark:0});return read(new Response(body));},
   Blob,Uint8Array,downloadBlobAsFile:blob=>files.push(blob.size),showToast:(text,kind)=>kinds.push(kind+(/NOT_ALLOWED_NOW/.test(text)?':stopped':'')),noticeReason:r=>r,fetchSpiFlashStatus:async()=>null});
  const chunk=async(_off,len)=>{reads.push(len);if(reads.length>startsAt)committed=true;return new Uint8Array(len);};Object.assign(d,{fetchSpiFlashChunkViaSerial:chunk,fetchSpiFlashRemoteChunk:chunk});
  vm.runInContext('const SPI_FLASH_SERIAL_CHUNK_BYTES=100,SPI_FLASH_REMOTE_CHUNK_BYTES=100,BOARD_RECORD_READ_PATH="/storage/spi_flash/read";'+
   pick('flash7-storage.js',['refuseBoardRecordDownload','assertBoardRecordDownloadAllowed','readStorageDownloadResponseBlob','transferSpiFlashRecord','downloadSpiFlashDumpViaSerial','downloadSpiFlashDumpViaFlashLink','downloadSpiFlashDump']),d);
  const ok=await d.downloadSpiFlashDump({name:'F1',origin:'avionics',offset:0,bytes:1000});return[ok,files,kinds,stream,reads.length];};
 assert.deepEqual([await load(1100),await load(300)],[[true,[1100],['success'],[],1],[false,[],['error'],[],1]]);
 for(const path of ['usb','radio']){assert.deepEqual(await load(0,{path}),[true,[1080],['success'],[false,true],10]);
  assert.deepEqual(await load(0,{path,startsAt:3}),[false,[],['error:stopped'],[false,true],4],path+': the live data comes back');}
 assert.deepEqual(await load(1100,{startsAt:3}),[false,[],['error:stopped'],[],1]);
 for(const path of ['http','usb','radio'])assert.deepEqual(await load(1100,{path,refused:true}),[false,[],[],[],0],path+': the live data is never held back');
 // The window asks before its confirmation and again after it; the recordings of the app stay available.
 {const list=pick('flash7-storage.js',['ensureDataListOverlay','startDataListDownloadSelection']);
  assert.match(list,/kind !== "app" && refuseBoardRecordDownload\(\);\s*if\(refused\(\)\) return;\s*const confirmed[^\n]*\s*if\(!confirmed \|\| refused\(\)\) return;/);assert.match(list,/!== "app" && refuseBoardRecordDownload\(\)\) return;/);}
 assert.match(pick('flash7-mission.js',['saveMissionProfileToBoard']),/^[^\n]*\n[^\n]*refuseCommand\("\/mission_profile"\)\) return false;/);
 // The launch conditions count until the last confirmation.
 const begin=async blocked=>{const sent=[],m=vm.createContext({el:{},setOverlayVisible(){},ensureFlightLoggingForMission:async()=>true,missionStandbyUnsafeStageIds:()=>[],getLaunchGuard:()=>({blocked}),showLaunchGuardToast(){},
   sendAnsweredCommand:async cmd=>{sent.push(cmd.http);return{ok:false,refused:true,reason:'BUSY'};},wasRefusalExplained:()=>true});
  vm.runInContext(pick('flash7-views.js',['confirmMissionStandbyFromUi']),m);await m.confirmMissionStandbyFromUi();return sent;};
 assert.deepEqual([await begin(true),await begin(false)],[[],['/mission_standby']]);
 // The launcher must not move while any pyro output is on.
 assert.match(pick('flash7-views.js',['canOperateLauncher']),/Number\(latestTelemetry\.rly\) > 0/);
}

// Commands that do not arrive are a link problem, not an error of the screen.
async function undeliveredCommands(){
 const make=({usb=false,usbOk=true,reply=()=>{throw new TypeError('Failed to fetch');}}={})=>{
  const alarms=[];let now=100000;
  const c=vm.createContext({Date:{now:()=>now},alarms,silentExceptionState:{},simEnabled:false,lockoutLatched:false,serialEnabled:usb,serialConnected:usb,serialTxEnabled:usb,LOCKOUT_BYPASS_PATHS:[],
   CMD_HTTP_TIMEOUT_CRITICAL_MS:900,CMD_HTTP_TIMEOUT_DEFAULT_MS:2200,CRITICAL_COMMAND_PATHS:['/abort'],serialLineForCommand:text=>text||'',isCoreConfigCommand:()=>false,refuseCommand:()=>false,getApiBaseForCommands:()=>'',
   withRequestTimeout:(ms,run)=>run({}),fetch:async()=>reply(),serialWriteLine:async()=>usbOk,addLogLine(){},addDebugLog(){},t:key=>key,notifyAlarm:code=>alarms.push(code)});
  vm.runInContext(pick('flash7-command.js',['sendCommandHttp','sendCommand'])+pick('flash7-views.js',['reportSilentException']),c);
  return{alarms,send:async(path,n=3,gap=100)=>{let r;for(let i=0;i<n;i++){r=await c.sendCommand({http:path,ser:path},false);now+=gap;}await new Promise(setImmediate);return r;},report:(...a)=>c.reportSilentException(...a)};
 };
 let c=make();assert.equal((await c.send('/set?cd_ms=1',2)).ok,false);assert.deepEqual(c.alarms,[]);await c.send('/set?cd_ms=1',1);assert.deepEqual(c.alarms,['COMMAND_UNDELIVERED'],'the third failure names the link');
 c=make();await c.send('/set?cd_ms=1',4,3000);assert.deepEqual(c.alarms,[],'single failures far apart do not');
 c=make({usb:true});assert.equal((await c.send('/abort',5)).ok,true);assert.deepEqual(c.alarms,[],'USB delivered it, so the missing Wi-Fi is no problem');
 c=make({usb:true,usbOk:false});await c.send('/abort');assert.deepEqual(c.alarms,['COMMAND_UNDELIVERED'],'neither USB nor Wi-Fi');
 c=make({reply:()=>({ok:false,status:409,text:async()=>'BUSY'})});await c.send('/set?cd_ms=1',5);assert.deepEqual(c.alarms,[],'a board that refuses was reached');
 c=make();for(let i=0;i<3;i++)c.report('map',new Error('x'));assert.deepEqual(c.alarms,['INTERNAL_EXCEPTION'],'an error of the screen keeps its own notice');
 assert.match(read('flash7-views.js'),/reportSilentException\("servo-http", result\.error, "COMMAND_UNDELIVERED"\)/);assert.match(read('flash7-views.js'),/COMMAND_UNDELIVERED: \{/);
}

// The automatic raise of the launcher ends with the attitude data.
function launcherWatch(){
 const run=steps=>{
  const sent=[],toasts=[],timers=new Map();let now=10000,id=0;
  const c=vm.createContext({Date:{now:()=>now},launcherAutoActive:false,launcherAutoWatch:null,launcherPitchEst:null,launcherPitchEstMs:0,launcherUpHold:null,launcherDownHold:null,launcherOverlayEl:null,
   lockoutLatched:false,safetyModeEnabled:false,usable:true,liveGyroLastRateY:0,sent,toasts,t:key=>key,addLogLine(){},showToast:text=>toasts.push(text),closeLauncherAutoConfirm(){},
   sendCommand:command=>sent.push(command.ser),setInterval:(f,ms)=>{timers.set(++id,{f,ms,at:now+ms});return id;},clearInterval:key=>timers.delete(key),setTimeout:()=>0,clearTimeout(){},
   clampLocal:(v,a,b)=>Math.max(a,Math.min(b,v)),getGyroDisplayPitchDeg:()=>0,LAUNCHER_HOLD_INTERVAL_MS:100,canOperateLauncher:()=>c.usable});
  vm.runInContext(['LAUNCHER_AUTO_STOP_DEG','LAUNCHER_AUTO_DATA_TIMEOUT_MS'].map(n=>constant('flash7-hardware.js',n)).join('')+
   pick('flash7-hardware.js',['stopLauncherHold','stopLauncherAuto','updateLauncherAutoTilt','checkLauncherAuto','startLauncherAuto'])+
   'function startLauncherHold(){launcherUpHold=setInterval(()=>sendCommand({ser:"UP"}),200);}',c);
  const pass=(ms,data)=>{for(const end=now+ms;now<end;){now+=50;if(data)c.updateLauncherAutoTilt();for(const timer of [...timers.values()])if(now>=timer.at){timer.at+=timer.ms;timer.f();}}};
  steps(c,pass);return{active:c.launcherAutoActive,sent,toasts:plain(toasts),timers:timers.size};
 };
 let r=run((c,pass)=>{c.startLauncherAuto();pass(4000,true);});assert.equal(r.active,true,'goes on while the attitude arrives');
 r=run((c,pass)=>{c.startLauncherAuto();pass(1000,true);pass(1400,false);});assert.equal(r.active,true,'a short gap is no reason to stop');
 r=run((c,pass)=>{c.startLauncherAuto();pass(1000,true);pass(6000,false);});
 assert.deepEqual([r.active,r.timers,r.sent.at(-1),r.toasts.at(-1)],[false,0,'LAUNCHER STOP','launcherAutoNoDataToast']);assert.ok(r.sent.filter(s=>s==='UP').length<=14,'no raise command after the stop');
 r=run((c,pass)=>{c.startLauncherAuto();pass(1000,true);c.usable=false;pass(400,true);});assert.deepEqual([r.active,r.timers,r.toasts.at(-1)],[false,0,'launcherAutoBlockedToast']);
 r=run(c=>{c.usable=false;c.startLauncherAuto();});assert.deepEqual(r,{active:false,sent:[],toasts:['launcherAutoBlockedToast'],timers:0},'does not claim to move when it may not');
}

// A damaged place of a recording costs only the records it touches.
function damagedRecording(){
 const file='flash7-charts-replay.js',SIZE=16+20,MARK=0xB00B;
 const c=vm.createContext({DataView});
 const limits=[...read(file).matchAll(/^    const REPLAY_BIN_\w+ = [^;]+;/gm)].map(m=>m[0]).join('');
 vm.runInContext(limits+pick(file,['replayCrc16Ccitt','replayFindNextBinRecord'])+'globalThis.HEADER=REPLAY_BIN_RECORD_HEADER_BYTES;',c);
 const build=(count,version)=>{
  const dv=new DataView(new ArrayBuffer(count*SIZE));
  for(let i=0;i<count;i++){const at=i*SIZE;dv.setUint16(at,MARK,true);dv.setUint8(at+2,version);dv.setUint16(at+4,SIZE-c.HEADER,true);
   for(let k=c.HEADER;k<SIZE;k++)dv.setUint8(at+k,(i*7+k)&255);
   dv.setUint16(at+6,version>=2?c.replayCrc16Ccitt(dv,at+c.HEADER,SIZE-c.HEADER):0,true);}
  return dv;
 };
 for(const version of [1,2,6]){
  const dv=build(6,version),end=dv.byteLength;
  assert.equal(c.replayFindNextBinRecord(dv,1,end,MARK),SIZE,'finds the next record of version '+version);
  assert.equal(c.replayFindNextBinRecord(dv,5*SIZE+1,end,MARK),end,'nothing after the last one');
  dv.setUint16(2*SIZE,0,true);assert.equal(c.replayFindNextBinRecord(dv,SIZE+1,end,MARK),3*SIZE);
 }
 const dv=build(4,6);dv.setUint8(SIZE+20,dv.getUint8(SIZE+20)^255);assert.equal(c.replayFindNextBinRecord(dv,1,dv.byteLength,MARK),2*SIZE,'a wrong checksum proves nothing');
 dv.setUint16(2*SIZE+4,60000,true);assert.equal(c.replayFindNextBinRecord(dv,1,dv.byteLength,MARK),3*SIZE,'a size past the end is skipped');
 const parse=pick(file,['replayParseBinRecordRange']);
 assert.match(parse,/offset = replayFindNextBinRecord\(dv, offset \+ 1, end, marker\);/);assert.match(parse,/samples\.damagedPlaces = damagedPlaces;/);
}

// The app recording keeps the ejection as the live screen showed it.
function recordedEjection(){
 const c=vm.createContext({stageTelemetryModeActive:false,stageTelemetryStore:{1:{data:null}},readEjectionReport:data=>data});
 vm.runInContext(read('ui/shared/scene3d-parachute.js').match(/^function getEjectionTelemetry\([\s\S]*?^\}/m)[0]+pick('flash7-storage.js',['readRecordedDeploymentState']),c);
 const state=(deployment,primary,secondary)=>c.readRecordedDeploymentState({deployment,primary,secondary});
 assert.deepEqual([state(0,false,false),state(1,false,false),state(2,true,false),state(3,true,true),state(2,false,false),state(3,true,false),state(0,true,true)],[0,1,2,3,1,2,3]);
 c.stageTelemetryModeActive=true;c.stageTelemetryStore[1].data={deployment:2,primary:true,secondary:false};assert.equal(state(0,false,false),2,'with a ground board the vehicle counts');
 assert.match(pick('flash7-storage.js',['compactAppDataSample']),/deployment_state:readRecordedDeploymentState\(data\)/);
}

(async()=>{
 packetNumbers();alarmNumbers();oneWebSocket();await commandResults();await boardAnswers();await separateSources();await undeliveredCommands();launcherWatch();damagedRecording();recordedEjection();
 console.log('FLASH7 fault recovery: PASS (board restarts, one WebSocket, command results, answers of the board, simulation and replay apart from the board, undelivered commands, launcher without attitude data, damaged recordings, recorded ejection)');
})().catch(error=>{console.error(error);process.exitCode=1;});
