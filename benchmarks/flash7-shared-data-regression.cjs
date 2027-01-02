/* Shared rules behind board requests, stored flight records, storage replies, chart axes, chart files and translations. */
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const read=file=>fs.readFileSync(path.join(__dirname,'../scripts',file),'utf8');
const functions=(file,names)=>names.map(name=>{
 const match=read(file).match(new RegExp('^    (?:async )?function '+name+'\\([\\s\\S]*?^    \\}\\n','m'));assert.ok(match,name+' exists');return match[0];
}).join('');
const plain=value=>JSON.parse(JSON.stringify(value));

async function requests(){
 const make=(reply,base='')=>{
  const timers=[],seen=[];
  class AbortController{constructor(){this.signal={};}abort(){this.signal.aborted=true;this.signal.stop?.(Object.assign(new Error('aborted'),{name:'AbortError'}));}}
  const untilAbort=signal=>new Promise((_,reject)=>{signal.stop=reject;setImmediate(()=>timers.filter(t=>t.on).forEach(t=>t.run()));});
  const c=vm.createContext({AbortController,getApiBaseForCommands:()=>base,shouldUseNativeBoardHttp:()=>false,Date,
   setTimeout:(run,ms)=>{const t={run,ms,on:true};timers.push(t);return t;},clearTimeout:t=>{t.on=false;},
   fetch:async(url,options)=>{const {signal,...rest}=options;seen.push([url,rest]);return reply(()=>untilAbort(signal));}});
  vm.runInContext(functions('flash7-core.js',['createAbortControllerSafe','withRequestTimeout'])+
   functions('flash7-transport.js',['fetchJsonTimeout','requestBoardCommandHttp','sendBoardActionHttp'])+functions('flash7-storage.js',['requestStorageHttp','storageHttpError']),c);
  return{c,timers,seen};
 };
 const answer=(status,body)=>()=>({ok:status<300,status,text:async()=>body,json:async()=>JSON.parse(body)});
 let r=make(answer(200,' SAFE=1 '));
 assert.deepEqual(plain(await r.c.requestBoardCommandHttp('/set?safe=1',2400)),{ok:true,body:' SAFE=1 ',reason:'SAFE=1'});
 assert.deepEqual(r.seen,[['/set?safe=1',{cache:'no-cache'}]]);assert.deepEqual(r.timers.map(t=>[t.ms,t.on]),[[2400,false]],'no limit outlives its request');
 r=make(answer(500,''));assert.deepEqual(plain(await r.c.requestBoardCommandHttp('/x',9)),{ok:false,body:'',reason:'HTTP 500'});
 r=make(hang=>hang());assert.deepEqual(plain(await r.c.requestBoardCommandHttp('/x',9)),{ok:false,body:'',reason:'HTTP_TIMEOUT'});
 r=make(hang=>({ok:true,status:200,json:hang}));await assert.rejects(r.c.fetchJsonTimeout('/data',700),{name:'AbortError'},'the limit covers the reply body');assert.equal(r.timers[0].on,false);
 r=make(()=>{throw new Error('offline');});const lost=await r.c.sendBoardActionHttp('/servo');assert.deepEqual([lost.ok,lost.reason,lost.error.message,r.timers.length],[false,'offline','offline',0],'actuator commands carry no limit');
 r=make(answer(409,' BUSY '));assert.deepEqual(plain(await r.c.sendBoardActionHttp('/servo')),{ok:false,reason:'BUSY'});
 r=make(answer(200,'x'));assert.deepEqual(plain(await r.c.sendBoardActionHttp('/servo')),{ok:true,reason:'HTTP'});
 r=make(answer(200,'x'),'http://board');await r.c.requestStorageHttp('/list',3500,async()=>1);await r.c.requestStorageHttp('/init',6500,async()=>1,{init:{method:'POST'}});
 assert.deepEqual(r.seen,[['http://board/list',{cache:'no-store',mode:'cors'}],['http://board/init',{method:'POST',mode:'cors'}]]);
 r=make(answer(500,'FULL'));await assert.rejects(r.c.requestStorageHttp('/read',1,async res=>{throw await r.c.storageHttpError(res);}),{message:'FULL'});assert.equal(r.timers[0].on,false);
}

function records(){
 const source=read('flash7-charts-replay.js'),limits=[...source.matchAll(/^    const REPLAY_BIN_\w+ = [^;]+;/gm)].map(m=>m[0]).join('');
 const c=vm.createContext({DataView,LOADCELL_NOISE_DB_FALLBACK:.02,FLIGHT_PHASE_CODE_NAMES:['IDLE','BOOST','COAST','DESCENT']});
 vm.runInContext(limits+functions('flash7-charts-replay.js',['decodeReplaySamplePayload','decodeReplayLegacySample','decodeReplayV2Sample','decodeReplayV3Sample','decodeReplayGpsPhaseSample','decodeReplayV5Sample','decodeReplayV4OrV6Sample']),c);
 const dv=new DataView(new ArrayBuffer(96)),at=8,set=(type,offset,value)=>dv['set'+type](at+offset,value,true);
 set('Float32',0,.5);set('Float32',4,120);set('Int16',8,-1500);set('Int16',14,25);set('Int16',20,-4500);set('Int32',26,-2000);set('Uint16',30,5);set('Uint16',34,(1<<15)|(2<<8)|(1<<13)|(1<<12)|(1<<2));set('Uint8',36,2);
 set('Int32',40,1250);set('Int32',44,-77);set('Uint16',48,80);set('Uint16',50,0b1011);
 set('Int32',52,375000000);set('Int32',56,-2147483648);set('Int32',60,-1234);set('Uint16',64,300);set('Uint16',66,0b1001);
 set('Uint16',68,0xFFFF);set('Uint16',70,12);set('Int16',72,-763);set('Int16',74,0x00FF);set('Uint16',76,0b10011);set('Uint16',78,0x8000|372);set('Uint8',86,4);set('Uint8',87,0b101);
 const read1=(version,size,type=1)=>c.decodeReplaySamplePayload(dv,at,77,version,type,size),pick=(o,keys)=>keys.split(' ').map(k=>o[k]);
 const all={2:read1(2,40),3:read1(3,52),4:read1(4,68),5:read1(5,88),6:read1(6,80)};
 for(const sample of Object.values(all))assert.deepEqual(pick(sample,'p alt_m ax gx gr td lt st s ic ut'),[.5,120,-1.5,2.5,-45,-2000,.005,2,1,1,77],'bytes 0-39 mean the same in every version');
 assert.deepEqual(pick(all[2],'t hz'),[0,200]);assert.ok(!('hx_hz' in all[2]) && !('gps_lat' in all[3]) && !('sp' in all[3]));
 for(const v of [3,4,5,6])assert.deepEqual(pick(all[v],'t hz hx_hz lc_raw lc_ready lc_raw_ok lc_sat lc_offset_ok'),[1.25,80,80,-77,1,1,0,1]);
 for(const v of [4,5,6])assert.deepEqual(pick(all[v],'gps_lat gps_lon gps_alt gps_age_ms gps_fix gps_seen gps_time_valid sp flight_phase_code flight_phase deployment_state'),[37.5,null,-12.34,300,1,0,1,1,2,'COAST',2]);
 assert.deepEqual(pick(all[5],'flight_accel_raw_g flight_accel_filtered_g flight_fast_vertical_speed_mps vertical_speed_mps flight_transition_reason deployment_flags backup_executed'),[null,.012,-76.3,25.5,4,5,1]);
 assert.ok(!('speed_mps' in all[5]) && !('actual_speed_recorded' in all[5]),'a board record never claims an app speed');
 assert.deepEqual(pick(all[4],'speed_mps actual_speed_recorded actual_speed_source fl_rx_hz'),[null,0,'',undefined]);
 assert.deepEqual(pick(all[6],'speed_mps actual_speed_recorded actual_speed_source fl_rx_hz fl_rssi_dbm fl_rssi_age_ms fl_link fl_remote_valid fl_stage1 flash_link_role'),[37.2,1,'APP_DERIVED',6553.5,-76.3,255,1,1,0,'ground']);
 for(const [version,size,type] of [[2,39,1],[3,51,1],[4,67,1],[5,87,1],[6,79,1],[5,88,2],[7,96,1]])assert.equal(read1(version,size,type),null);
}

function storageReplies(){
 const c=vm.createContext({});vm.runInContext(functions('flash7-storage.js',['readSpiFlashAckFields','parseSpiFlashStatusAckMessage','readSpiFlashSessionItem','parseSpiFlashItemAckMessage','parseSpiFlashRemoteItemAckMessage']),c);
 const fields='count=3 idx=1 off=64 bytes=128.9 records=-4 SESSION=7 current=1 sync_flags=abc';
 const local=plain(c.parseSpiFlashItemAckMessage(' SPI_FLASH_ITEM '+fields)),remote=plain(c.parseSpiFlashRemoteItemAckMessage('SPI_FLASH_REMOTE_ITEM '+fields+' node=2 record_hz=0'));
 assert.deepEqual([local.count,local.idx,local.item.name,local.item.bytes,local.item.records,local.item.session_id,local.item.current,local.item.sync_flags],[3,1,'DATA-0002',128,0,7,1,0]);
 assert.deepEqual(remote.item,{...local.item,name:'FLASH7_REMOTE_0002',remote:true},'both lists read one item the same way');
 assert.deepEqual([remote.status.stage_node,remote.status.record_hz,remote.status.record_count],[2,1,0]);
 assert.deepEqual(plain(c.parseSpiFlashItemAckMessage('SPI_FLASH_ITEM count=0')),{count:0,idx:0,item:null});
 assert.equal(plain(c.parseSpiFlashRemoteItemAckMessage('SPI_FLASH_REMOTE_ITEM count=0 total_records=9')).status.record_count,9);
 const status=plain(c.parseSpiFlashStatusAckMessage('SPI_FLASH_STATUS ready=1 used=-5 records=2.5'));
 assert.deepEqual([status.ready,status.used_bytes,status.record_count,status.model,status.current_record_bytes],[1,-5,2.5,'W25Q256JVEIQ',68],'status keeps raw numbers');
 for(const parse of ['parseSpiFlashStatusAckMessage','parseSpiFlashItemAckMessage','parseSpiFlashRemoteItemAckMessage'])assert.equal(c[parse]('STREAM=1'),null);
}

function chartFiles(){
 const c=vm.createContext({TextEncoder,TextDecoder,Uint8Array,DataView,Date});vm.runInContext(read('flash7-zip.js')+read('flash7-export.js'),c);
 const chart={sheetName:'S',startRow:2,endRow:4,xLabelCol:'H',chart1:{title:'One',cardStyle:'flightCard',series:[{col:'B',nameCell:'S!$B$1'}]},chart2:{title:'Two',majorUnit:2,yMin:0,cardStyle:'flightCard',series:[{col:'C',nameCell:'S!$C$1'},{col:'D',nameCell:'S!$D$1',color:'FF0000'}]},chart3:{title:'<3>'}};
 const text=Buffer.from(c.FLASH7_EXPORT.buildXlsxBytes([{name:'S',rows:[['a'],[1]]}],chart)).toString('utf8'),files=text.split('<c:chartSpace ').slice(1).map(xml=>xml.split('</c:chartSpace>')[0]);
 const count=(xml,tag)=>xml.split(tag).length-1;
 assert.deepEqual(files.map(f=>[count(f,'<c:areaChart>'),count(f,'<c:lineChart>'),count(f,'<c:ser>'),count(f,'<c:legend>'),count(f,'<c:catAx>'),count(f,'<c:valAx>')]),[[1,1,2,0,1,1],[0,1,2,1,1,1],[1,1,2,0,1,1]]);
 for(const xml of files){const ids=[...xml.matchAll(/<c:axId val="(\d+)"/g)].map(m=>m[1]);assert.equal(new Set(ids).size,2,'plots and axes share two ids');assert.ok(xml.includes('S!$H$2:$H$4'));}
 assert.ok(files[1].includes('<c:min val="0"/>') && files[1].includes('<c:majorUnit val="2"/>') && files[2].includes('&lt;3&gt;'));
}

function chartAxes(){
 const calls=[],ctx=new Proxy({},{get:(target,key)=>key in target?target[key]:(...args)=>{calls.push([key,...args]);return{addColorStop(){}};}});
 const c=vm.createContext({document:{getElementById:()=>({})},ensureCanvasSize:()=>({w:300,h:200,ctx}),t:key=>key,chartTimeHistory:[0,1000,2000],firstSampleMs:0,getViewIndices:data=>({start:0,end:data.length-1}),
  getChartAxisDigits:()=>1,formatFixedDisplay:(value,digits)=>Number(value).toFixed(digits),colorToRgba:color=>color});
 vm.runInContext(functions('flash7-charts-replay.js',['getChartPlotBox','getNiceStep','buildNiceTicks','expandChartValueRange','getChartTimeMeta','chartTimeValueSec','formatChartAxisNumber','formatChartTimeTick','drawChartAxes','drawChartNoData','getChartPlotArea','drawChartFrame','drawChart','drawChartMulti','drawChartDualAxis']),c);
 const run=call=>{calls.length=0;vm.runInContext(call,c);return plain(calls);},labels=list=>list.filter(x=>x[0]==='fillText' && !/AVG|MAX/.test(x[1]));
 const one=run("drawChart('a',[1,2,3],'#111',{})"),many=run("drawChartMulti('a',[[1,2,3]],['#111'],{})");
 const xs=list=>list.filter(x=>/^(moveTo|lineTo)$/.test(x[0])).map(x=>x[1]),line=run("chartTimeHistory=[];drawChartMulti('a',[[1,2,3]],['#111'],{});chartTimeHistory=[0,1000,2000]");
 assert.deepEqual([xs(many).slice(-3),xs(line).slice(-3)],[[24,159,294],[24,159,294]],'samples span the plot with and without a clock');
 assert.ok(labels(one).length>5);assert.deepEqual(labels(one),labels(many),'one series and several series share their axes');
 for(const call of ["drawChart('a',[],'#111',{})","drawChartMulti('a',[[]],[],{})","drawChartDualAxis('a',[],[],'#111','#222',{})"])assert.deepEqual(labels(run(call)),[['fillText','chartNoData',150,100]]);
}

function translations(){
 const lines=read('flash7-i18n.js').split('\n'),groups={};let language='';
 for(const line of lines){const start=line.match(/^      (\w+): \{$/),key=line.match(/^        (\w+):/);if(start)groups[language=start[1]]=[];else if(key)groups[language].push(key[1]);}
 for(const [name,keys] of Object.entries(groups))assert.equal(new Set(keys).size,keys.length,name+' writes every text once');
 assert.deepEqual([...groups.ko].sort(),[...groups.en].sort(),'both languages cover the same texts');
}

// The board refuses or cuts values outside these limits, so the app keeps them in one table and every way in goes through it.
function boardSettings(){
 const shell=read('flash7-shell.js'),table=shell.slice(shell.indexOf('    const MISSION_BOARD_SETTINGS'),shell.indexOf('    function clampToRange'));
 const c=vm.createContext({uiSettings:null});
 vm.runInContext(table+functions('flash7-shell.js',['clampToRange','clampCountdownMs','getCountdownDurationMs'])+functions('flash7-bootstrap.js',['clampSettingInt'])+
  'globalThis.list=MISSION_BOARD_SETTINGS;globalThis.ignition=IGNITION_MS_RANGE;globalThis.countdown=COUNTDOWN_SEC_RANGE;globalThis.pyro=PYRO_TEST_MS_RANGE;',c);
 assert.deepEqual(plain(c.list).map(s=>[s.wire,s.min,s.max,s.fallback]),[
  ['mission_s1_sep_backup_ms',500,15000,2500],['mission_s1_eject_delay_ms',100,10000,1000],['mission_s2_eject_delay_ms',8000,30000,10500],
  ['mission_launch_grace_ms',1000,30000,5000],['mission_link_loss_ms',200,5000,500],
  ['mission_s1_sep_angle_deg',0,180,80],['mission_s1_eject_angle_deg',0,180,80],['mission_s2_eject_angle_deg',0,180,0]],'a changed limit must also change in the firmware');
 const html=fs.readFileSync(path.join(__dirname,'../ui/shared/document.html'),'utf8');
 const box=id=>{const tag=html.match(new RegExp('<input id="'+id+'"[^>]*>'));assert.ok(tag,id+' exists');return['min','max'].map(k=>Number(tag[0].match(new RegExp(' '+k+'="(\\d+)"'))[1]));};
 for(const [id,range] of [...c.list.map(s=>[s.input,s]),['ignTimeInput',c.ignition],['countdownSecInput',c.countdown],['pyroControlDurationInput',c.pyro],['hardwarePyroDurationInput',c.pyro]])assert.deepEqual(box(id),[range.min,range.max],id+' offers the same limits');
 for(const file of ['flash7-shell.js','flash7-telemetry.js','flash7-transport.js','flash7-views.js','flash7-bootstrap.js'])assert.equal((read(file).match(/mission_s1_sep_backup_ms/g)||[]).length,file==='flash7-shell.js'?1:0,file+' takes the limits from the table');
 assert.deepEqual([[-1,0],[179.6,180],[999,180]].map(([v])=>c.clampToRange(c.list[5],v)),[0,180,180]);
 assert.deepEqual(['50','700.9','9999','x'].map(v=>c.clampSettingInt(v,c.ignition,1000)),[100,700,3000,1000]);
 assert.equal(c.getCountdownDurationMs(),10000);
 for(const [seconds,ms] of [[1,3000],[15,15000],[99,60000]]){c.uiSettings={countdownSec:seconds};assert.equal(c.getCountdownDurationMs(),ms);}
}

// What one received sample means, including fields that a board leaves out.
function sampleFields(){
 const c=vm.createContext({latestTelemetry:null,parsePressureMpa:d=>d.p,reconcileBoardControlTelemetry:(_name,value)=>value});
 vm.runInContext(functions('flash7-core.js',['optionalNumber'])+functions('flash7-telemetry.js',['optionalFlag','resolveSampleTimeMs','readSensorFields','readSequenceFields','readBoardSwitches','formatSequenceClock','createBoardClock','followBoardClock'])+"const BOARD_CLOCK_JUMP_MS=5000;let simEnabled=false,log=0,boardClock=createBoardClock();const addLogLine=()=>{log++;};"+
  'globalThis.fresh=()=>{simEnabled=false;log=0;boardClock=createBoardClock();};globalThis.sim=on=>{simEnabled=on;};globalThis.logs=()=>log;globalThis.offset=()=>boardClock.offsetMs;',c);
 assert.deepEqual([null,undefined,'x','5',0,NaN].map(c.optionalNumber),[null,null,null,5,0,null]);assert.deepEqual([null,0,'1',4].map(c.optionalFlag),[null,0,1,1]);
 assert.deepEqual([[{ut:5,_replayTsMs:9},false],[{ut:5,_replayTsMs:9},true],[{},false],[{ut:5},true]].map(([d,replay])=>{c.fresh();return c.resolveSampleTimeMs(d,replay,77);}),[5,9,77,77]);
 // [uptime, boot number, PC time]: the recorded time goes on when the board starts again.
 const times=rows=>{c.fresh();return rows.map(([ut,boot_session,host])=>c.resolveSampleTimeMs({ut,boot_session},false,host));};
 assert.deepEqual(times([[60000,7,1000],[60050,7,1050],[60040,7,1060],[300,8,4050],[350,8,4100]]),[60000,60050,60040,63030,63080],'a new boot number continues after the measured pause and a late copy is no restart');assert.equal(c.logs(),1);
 assert.deepEqual(times([[60000,0,1000],[300,0,4000],[350,0,4050]]),[60000,63000,63050],'a board without a boot number shows it by its uptime');
 assert.deepEqual(times([[3000,7,1000],[200,8,2000]]),[3000,4000],'an early restart is known by the boot number');
 assert.deepEqual(times([[1000,0,1000],[1050,7,1050],[0,0,1100],[1150,7,1150]]),[1000,1050,1100,1150],'a boot number that appears late and a missing uptime change nothing');assert.equal(c.logs(),0);
 assert.deepEqual(times([[1000,7,1000],[900000,7,1100],[1200,7,1200],[900200,7,1300]]),[1000,1100,1200,1300],'two clocks in turn do not add up');
 assert.deepEqual(times([[1000,7,1000],[61000,7,61000]]),[1000,61000],'a long silence is not a restart');
 assert.deepEqual(times([[0,0,5000],[40,0,5050],[90,0,5100]]),[5000,5050,5100],'the first uptime follows the PC clock');
 c.fresh();c.resolveSampleTimeMs({ut:50000,boot_session:7},false,1000);c.sim(true);assert.equal(c.resolveSampleTimeMs({ut:49000},false,2000),51000);c.sim(false);
 assert.equal(c.resolveSampleTimeMs({ut:52000,boot_session:7},false,3000),52000,'the simulation and the board share one recorded time');
 assert.deepEqual([c.readSensorFields({ax:1,accel_x:2}).ax,c.readSensorFields({accel_x:2}).ax,c.readSensorFields({}).az],[1,2,0]);
 assert.deepEqual(plain(c.readSequenceFields({state:2,td:'-300'})),{sequenceStateCode:2,sequenceTimeMs:-300,uw:0,ab:0,ar:null,gs:0,mode:-1});
 const on=c.readBoardSwitches({s:1,ic:1,r:3,sm:1,al:0});assert.deepEqual([on.swOn,on.icOn,on.relayMask,on.sm,on.armLockOn,on.physicalArmOn],[true,true,3,1,false,true]);
 const locked=c.readBoardSwitches({s:0,ic:0,al:1,sp:0});assert.deepEqual([locked.swOn,locked.armLockOn,locked.physicalArmKnown,locked.physicalArmOn],[true,true,true,false],'a locked ARM counts as on while the real switch is off');
 c.latestTelemetry={sw:1,ic:1,rly:2};const kept=c.readBoardSwitches({s:'?',ic:'?',r:'?'});assert.deepEqual([kept.swOn,kept.icOn,kept.icKnown,kept.relayMask],[true,true,false,2],'unreadable values keep the previous ones');
 const left=c.readBoardSwitches({});assert.deepEqual([left.swOn,left.icOn,left.icKnown,left.relayMask,left.physicalArmKnown],[true,true,false,2,false],'so do values that the board left out');
 c.latestTelemetry=null;const none=c.readBoardSwitches({});assert.deepEqual([none.swOn,none.icOn,none.icKnown,none.relayMask],[false,false,false,0],'nothing counts as connected before it was reported');
 assert.deepEqual([0,61234,-5].map(c.formatSequenceClock),['00:00:00','01:01:23','00:00:00']);
}

// Two ground boards can pass on the same packet twice, or an older one after a newer one.
function receivedPackets(){
 const c=vm.createContext({normalizeDataOrigin:data=>data.data_origin||'local'});
 vm.runInContext("const BOARD_CLOCK_JUMP_MS=5000,LATE_PACKET_MAX_WAIT_MS=1000;let simEnabled=false,single=true,newestSample;const isSingleStageMission=()=>single;"+read('flash7-telemetry.js').match(/const LINK_FIELD_PATTERN = .*;/)[0]+
  functions('flash7-telemetry.js',['isSamePacket','classifyIncomingSample'])+
  "globalThis.fresh=(sim,one)=>{simEnabled=sim;single=one;newestSample={source:'',uptimeMs:NaN,hostMs:0,data:null,repeats:0};};",c);
 const run=(rows,{sim=false,one=true}={})=>{c.fresh(sim,one);return rows.map(([data,host])=>c.classifyIncomingSample(data,host)).join(' ');};
 const packet=(ut,more)=>({ut,seq:ut/100,boot_session:7,fl_node:1,data_origin:'avionics',alt_m:ut/10,attitude_q:[1,0,0,ut],fl_rssi_dbm:-90,...more});
 const overlap=[[packet(1000),0],[packet(1000,{fl_rssi_dbm:-70,fl_rssi_age_ms:4}),5],[packet(1100),100],[packet(1200),200],[packet(1100),205],[packet(1200),206],[packet(1300),300]];
 assert.equal(run(overlap),'new repeat new new late repeat new','a second antenna adds no second record and no step back');
 assert.equal(run(overlap,{one:false}),Array(7).fill('new').join(' '),'PIONEER stays as it was');assert.equal(run(overlap,{sim:true}),Array(7).fill('new').join(' '));
 assert.equal(run([[packet(1000),0],[packet(1000,{st:2}),5],[packet(1000,{attitude_q:[0,1,0,0]}),9]]),'new new new','a changed value is always taken, also with the same board time');
 assert.equal(run([[packet(60000),0],[packet(300),3000],[packet(400),3100]]),'new new new','a restart is no late packet');
 assert.equal(run([[packet(3000),0],[packet(200,{boot_session:8}),900],[packet(300,{boot_session:8}),1000]]),'new new new','an early restart is known by the boot number');
 assert.equal(run([[packet(3000,{boot_session:null}),0],[packet(200,{boot_session:null}),900],[packet(300,{boot_session:null}),1100],[packet(400,{boot_session:null}),1200]]),'new late new new','without a boot number the older time is accepted after a second');
 assert.equal(run([[packet(1000),0],[packet(900,{data_origin:'local'}),50],[packet(1100),100],[packet(950,{data_origin:'local'}),150]]),'new new new new','the ground board and the vehicle have clocks of their own');
 assert.equal(run([[{},0],[{ut:0},1],[null,2],[{ut:0},3]]),'new new new new','nothing is dropped without a board time');
}
receivedPackets();

// Samples stored in the same moment must not stretch the interval in the header of the record.
function recordedInterval(){
 const c=vm.createContext({Date:{now:()=>c.now},now:0,normalizeDataOrigin:()=>'local',finalizeAppDataSession(){},flushAppDataSamples(){},compactAppDataSample:data=>data,makeAppDataSession:origin=>({origin,samplePeriodMs:0,lastUptimeMs:NaN,lastReceivedAt:0})});
 vm.runInContext("const simEnabled=false,flightDataLoggingEnabled=true,APP_DATA_SESSION_GAP_MS=5000,APP_DATA_CHUNK_SAMPLES=1e9;let appDataSession=null,appDataLastStoredAtMs=0,appDataPendingSamples=[];"+functions('flash7-storage.js',['recordIncomingSampleToApp'])+'globalThis.out=()=>[appDataPendingSamples.length,Math.round(appDataSession.samplePeriodMs)];',c);
 const feed=(count,bunch,sample)=>{for(let i=0;i<count;i++){c.now=1e6+Math.floor(i/bunch)*bunch*10;c.recordIncomingSampleToApp(sample(i),'SER',false);}return plain(c.out());};
 assert.deepEqual(feed(300,2,i=>({ut:5000+i*10})),[300,10],'pairs of a 100 Hz board are 10 ms apart');
}
recordedInterval();

// ARAEA-I: a board that stops recording in flight does not stop the record of the app; switching it off by hand does.
function recordKeptInFlight(){
 const c=vm.createContext({Date:{now:()=>c.now},now:0,committed:true,single:true,ended:0,isVehicleCommitted:()=>c.committed,isSingleStageMission:()=>c.single,finalizeAppDataSession(){c.ended++;},syncFlightDataLoggingUi(){}});
 vm.runInContext('let flightDataLoggingEnabled=true,flightDataLoggingPending=false,flightDataLoggingKnown=true,flightDataLoggingDesired=null,appRecordKeptAtMs=0;'+read('flash7-storage.js').match(/^    const KEPT_RECORD_AFTER_MS = .*$/m)[0]+'\n'+
  functions('flash7-storage.js',['commitFlightDataLoggingState','isAppRecordKept'])+'globalThis.ask=()=>{flightDataLoggingPending=true;flightDataLoggingDesired=false;};',c);
 const start=(values)=>{Object.assign(c,{now:1e6,committed:true,single:true},values);c.commitFlightDataLoggingState(true);c.ended=0;},records=at=>{c.now=1e6+at;return c.isAppRecordKept(c.now);};
 start();c.commitFlightDataLoggingState(false);assert.deepEqual([c.ended,records(10),records(3600000)],[0,true,true],'goes on for the whole flight');
 c.committed=false;assert.deepEqual([records(3890000),c.ended],[true,0],'and after a restart of the board in the air');assert.deepEqual([records(3910001),c.ended,records(3910002)],[false,1,false],'but not for ever');
 start();c.commitFlightDataLoggingState(false);c.commitFlightDataLoggingState(true);assert.deepEqual([records(10),c.ended],[false,0],'the board records again: one record');
 start();c.ask();c.commitFlightDataLoggingState(false);assert.deepEqual([records(10),c.ended],[false,1],'switched off by hand');
 start({committed:false});c.commitFlightDataLoggingState(false);assert.deepEqual([records(10),c.ended],[false,1],'on the ground');
 start({single:false});c.commitFlightDataLoggingState(false);assert.deepEqual([records(10),c.ended],[false,1],'two-stage missions as before');
}
recordKeptInFlight();

// Alarms of ARAEA-I about its barometer, its record and the packets per second.
function vehicleAlarms(){
 const c=vm.createContext({Date:{now:()=>c.now},now:0,simEnabled:false,isReplayDataSourceActive:false,lastOkMs:0,wsEverConnected:false,connOk:true,wsConnected:false,serialConnected:true,sampleCounter:9,DATA_TIMEOUT_ALARM_MS:1e12,rxHzWindow:10,
  single:true,ground:false,flightMode:true,committed:false,left:false,flashLinkUiStage2Mode:false,virtualMissionActive:false,flightRecord:{landed:false},latestTelemetry:{baro:1},flightDataLoggingKnown:true,flightDataLoggingPending:false,flightDataLoggingEnabled:true,appRecordKeptAtMs:0,
  isSingleStageMission:()=>c.single,isFlashLinkGroundUi:()=>c.ground,isFlashLinkGroundModeSelected:()=>c.ground,isFlightModeUi:()=>c.flightMode,isVehicleCommitted:()=>c.committed,hasRocketLeftPad:()=>c.left,t:key=>key,
  on:{},setAlarmActive:(code,active,params)=>{c.on[code]=active?(params||true):false;}});
 vm.runInContext(read('flash7-core.js').match(/^    const STREAM_RATES = [\s\S]*?^    \}\);/m)[0]+read('flash7-views.js').match(/^    const BARO_ALARM_HOLD_MS = .*\n.*$/m)[0]+'\n'+read('flash7-telemetry.js').match(/^    let wasRadioBarometerSeen = .*$/m)[0]+'\n'+
  read('flash7-core.js').match(/^    function getStreamRate\(\)[\s\S]*?^    \}/m)[0]+'\n'+[...read('flash7-core.js').matchAll(/^    function (?:targetStreamHz|isReceiveRateWatched)\(\).*$/gm)].join('\n')+'\n'+
  functions('flash7-views.js',['telemetryBool','isVehicleAlarmWatched','hasBarometerFailed','isFlightUnrecorded','evaluateRuntimeAlarms'])+functions('flash7-telemetry.js',['readVehicleBarometer']),c);
 const at=(now,values)=>{Object.assign(c,{now},values);c.evaluateRuntimeAlarms(now);return c.on;};
 assert.equal(at(1000,{latestTelemetry:{baro:0}}).BARO_FAILED,false,'a board that starts gets a second');assert.equal(at(2000).BARO_FAILED.advice,'alarmBaroOnPad');assert.equal(at(2100,{left:true}).BARO_FAILED.advice,'alarmBaroInFlight');
 assert.equal(at(2200,{latestTelemetry:{baro:null}}).BARO_FAILED,false,'unknown is no failure');at(3000,{latestTelemetry:{baro:0}});assert.equal(at(5000,{single:false}).BARO_FAILED,false);assert.equal(at(7000,{single:true,flightMode:false}).BARO_FAILED,false,'thrust tests need no barometer');
 assert.equal(at(8000,{flightMode:true,latestTelemetry:{baro:1},flightDataLoggingEnabled:false}).BOARD_RECORD_STOPPED,false,'on the ground');assert.equal(at(8100,{committed:true}).BOARD_RECORD_STOPPED.app,'alarmAppNotRecording');assert.equal(at(8200,{appRecordKeptAtMs:1}).BOARD_RECORD_STOPPED.app,'alarmAppStillRecords');
 for(const values of [{virtualMissionActive:true},{virtualMissionActive:false,flightDataLoggingPending:true},{flightDataLoggingPending:false,flightDataLoggingKnown:false},{flightDataLoggingKnown:true,flightRecord:{landed:true}},{flightRecord:{landed:false},simEnabled:true}])assert.equal(at(8300,values).BOARD_RECORD_STOPPED,false,JSON.stringify(values));
 // Ten packets a second are normal over the radio, also with the ground board on USB, and slow for a board on the cable or on Wi-Fi.
 const slow=(hz,values)=>{at(9000,{simEnabled:false,committed:false,rxHzWindow:hz,...values});return !!c.on.RX_HZ_DROP;};
 assert.deepEqual([slow(10,{ground:true}),slow(7),c.on.RX_HZ_DROP.target,slow(9),slow(10,{ground:false,wsConnected:true}),slow(95),slow(40,{flashLinkUiStage2Mode:true,ground:true}),slow(30)],[false,true,10,false,true,false,false,true]);
 // The vehicle's barometer, not the missing one of the ground board.
 const baro=(data,ground)=>{c.ground=ground;return c.readVehicleBarometer(data);};
 assert.deepEqual([baro({bo:0},false),baro({bo:1},false),baro({},false)],[0,1,null]);
 assert.deepEqual([baro({bo:0,data_origin:'avionics'},true),baro({bo:0,data_origin:'local'},true),baro({bo:1,data_origin:'avionics'},true),baro({bo:0,data_origin:'avionics'},true),baro({bo:0,data_origin:'local'},true)],[null,null,1,0,null]);
}
vehicleAlarms();

(async()=>{
 await requests();records();storageReplies();chartFiles();chartAxes();translations();boardSettings();sampleFields();
 console.log('FLASH7 shared data: PASS (request limits, record versions 2-6, storage lists, chart axes and files, one text per key, one table of board limits, sample fields)');
})().catch(error=>{console.error(error);process.exitCode=1;});
