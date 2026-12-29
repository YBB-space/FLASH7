/* Radio link test of ARAEA-I (PDR2 p.87) and the one-minute check of the other missions, with the real dialog flow. */
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const read=file=>fs.readFileSync(path.join(__dirname,'../scripts',file),'utf8');
const views=read('flash7-views.js');
const sourceFunction=name=>{const match=views.match(new RegExp('^    function '+name+'\\([\\s\\S]*?^    \\}\\n','m'));assert.ok(match,name+' exists');return match[0];};
const constants=['FLASH_LINK_CHECK','FLASH_LINK_REPORT_COUNTDOWN_SEC'].map(name=>views.match(new RegExp('^    const '+name+' = .*;$','m'))[0]).join('\n');
const functions=['flashLinkReportPlan','getFlashLinkReportPlacementSteps','renderFlashLinkReportSteps','flashLinkReportRunLabel','flashLinkReportRemain','flashLinkReportPhaseLabel',
 'updateFlashLinkReportUi','clearFlashLinkReportTimer','showFlashLinkReportOverlay','hideFlashLinkReportOverlay','resetFlashLinkReport','abortFlashLinkReport','startFlashLinkReport',
 'startFlashLinkReportCountdown','handleFlashLinkReportControl','beginFlashLinkReportCapture','finishFlashLinkReportCapture','saveFlashLinkReport','recordFlashLinkReportSample',
 'flashLinkReportNumbers','calcNumberStats','calcFlashLinkReportStats','reportRound','reportText','exportFlashLinkCommunicationReport'].map(sourceFunction).join('');
const state=read('flash7-core.js').match(/const flashLinkReportState = \{[\s\S]*?\n    \};/)[0].replace('const','var');
function app({single=true}={}){
 let clock=1.8e12,timer=null;const later=[],toasts=[],files=[];
 const element=()=>({textContent:'',innerHTML:'',style:{},dataset:{},classList:{list:new Set(),contains(n){return this.list.has(n);},toggle(n,on){on?this.list.add(n):this.list.delete(n);}},
  attributes:{},getAttribute(n){return this.attributes[n];},setAttribute(n,v){this.attributes[n]=v;}});
 const el=new Proxy({},{get:(all,name)=>name==='settingsOverlay'?null:all[name]||=element()});
 const c=vm.createContext({console,el,currentLang:'ko',isSingleStageMission:()=>c.single,single,uiSettings:{},flashLinkUiRole:'ground',eventLog:[],
  Date:class extends Date{constructor(...args){super(...(args.length?args:[clock]));}static now(){return clock;}},
  setInterval:run=>timer=run,clearInterval:()=>{timer=null;},setTimeout:run=>later.push(run),
  t:key=>key,escapeHtmlText:String,addLogLine(){},showToast:text=>toasts.push(text),reportSilentException:(name,error)=>{throw error;},targetStreamHz:()=>100,normalizeFlashLinkRole:String,
  dataOriginLabel:String,setOverlayVisible:(node,on)=>node.classList.toggle('hidden',!on),hideSettings(){},Blob:class{},downloadBlobAsFile:(blob,name)=>files.push({name,...c.built}),
  buildXlsxBytes:(sheets,chart)=>{c.built={sheets:Object.fromEntries(sheets.map(s=>[s.name,s.rows])),order:sheets.map(s=>s.name).join(),chart};return new Uint8Array(1);}});
 vm.runInContext(state+constants+functions+read('ui/shared/link-test.js'),c);
 const press=id=>c.handleFlashLinkReportControl(id),report=()=>vm.runInContext('flashLinkReportState',c);
 return {c,el,toasts,files,press,report,now:()=>clock,
  start(){press('flashLinkReportBtn');press('flashLinkReportStart');press('flashLinkReportStart');},
  // One received frame every `ms`; link(t) changes the board's counters.
  play(seconds,link,{ms=100,timers=true,role='ground'}={}){
   for(const end=clock+seconds*1000;clock<end;){
    clock+=ms;if(timers&&timer)timer();
    const src=link();if(src)c.recordFlashLinkReportSample({role,rssiDbm:src.rssi??null,rxHz:10,lossPct:0,operational:true,stage2Mode:!c.single},src);
    while(later.length)later.shift()();
   }
  },
  silence(seconds){clock+=seconds*1000;},finish(){while(later.length)later.shift()();}
 };
}
// A ground board counting one packet per frame; `lost` drops packets, `paused` stops the rocket.
const board=()=>{const b={fl_rx_frames:500,fl_rx_drop:7,fl_crc_errors:0,fl_peer_age_ms:20,rssi:-90,count:0,lost:()=>false,paused:()=>false};
 b.next=()=>{b.count++;if(b.paused(b.count))b.fl_peer_age_ms+=100;else if(b.lost(b.count)){b.fl_rx_drop++;b.fl_peer_age_ms+=100;}else{b.fl_rx_frames++;b.fl_peer_age_ms=20;b.rssi=-90+(b.count%20);}
  return {fl_rx_frames:b.fl_rx_frames,fl_rx_drop:b.fl_rx_drop,fl_crc_errors:b.fl_crc_errors,fl_peer_age_ms:b.fl_peer_age_ms,rssi:b.rssi};};return b;};
const near=(value,expected,tolerance,what)=>assert.ok(Math.abs(value-expected)<=tolerance,`${what}: ${value} instead of ${expected}`);
const runRows=file=>Array.from(file.sheets['PDR TEST'].slice(2)).filter(row=>Array.isArray(row)&&Number.isInteger(row[0]));
const verdict=file=>file.sheets.INFO.find(row=>row.cells[0]==='Verdict').cells[1];
{ // Three clean runs pass; the workbook shows them, one row per second and the scale of the new radio.
 const a=app(),b=board();a.start();
 assert.match(a.el.flashLinkReportText.textContent,/1\/3회차 10분/);assert.equal(a.el.flashLinkReportHint.attributes['data-i18n'],'settingsFlashLinkTestHint');
 a.play(3.2,b.next);assert.equal(a.report().phase,'running');assert.match(a.el.flashLinkReportStatus.textContent,/^1\/3 REC (10:00|9:5\d)$/);
 a.play(300,b.next);assert.match(a.el.flashLinkReportBtn.textContent,/^1\/3회 측정 중 50%$/);assert.match(a.el.flashLinkReportProgress.textContent,/^(5:00|4:5\d)$/);
 a.play(301,b.next);assert.ok(a.toasts.at(-1).startsWith('통신 시험 1회차를 마쳤습니다\n수신율 '),a.toasts.at(-1));assert.match(a.toasts.at(-1),/합격$/);
 assert.match(a.el.flashLinkReportStatus.textContent,/^2\/3 /);assert.equal(a.files.length,0);
 a.play(1210,b.next);assert.equal(a.files.length,1);assert.equal(a.report().phase,'idle');assert.equal(a.report().runs.length,0);
 const [file]=a.files,rows=runRows(file);assert.equal(file.order,'INFO,SUMMARY,PDR TEST,SAMPLES,PROCEDURE,EVENT');assert.equal(verdict(file),'PASS - 세 번 모두 수신율과 끊김 기준 통과');
 assert.equal(a.toasts.at(-1),'통신 보고서를 엑셀 파일로 저장했습니다\n세 번 모두 수신율과 끊김 기준 통과');
 assert.equal(rows.length,3);for(const row of rows){assert.equal(row[2],600);assert.equal(row[3],6000);near(row[4],6000,2,'received');assert.equal(row[5],0);near(row[7],100,.05,'reception');assert.ok(row[8]<=.2);near(row[9],-89,.2,'lower 5 % RSSI');assert.equal(row[11],'PASS');}
 const samples=file.sheets.SAMPLES;near(samples.length,1800,6,'one row per second');assert.equal(samples[0].at(-1),'run');assert.deepEqual([samples[1].at(-1),samples.at(-1).at(-1)],[1,3]);assert.equal(samples[0].indexOf('rssi_dbm'),8);
 assert.deepEqual([file.chart.chart1.yMin,file.chart.chart1.yMax,file.chart.chart3.yMax],[-130,-10,20]);
 const criteria=Object.fromEntries(file.sheets['PDR TEST'].filter(row=>row.length===4).map(row=>[row[0],row]));
 assert.deepEqual([criteria['Downlink reception of every run'][2],criteria['Longest gap between valid packets'][2],criteria['Link margin'][2],criteria['Uplink diagnostic requests'][2]],['PASS','PASS','NOT MEASURED','NOT MEASURED'],'the workbook never claims what was not measured');
 assert.match(criteria['Link margin'][3],/-(?:89|88)\.\d dBm: passes when the measured limit is -(?:109|108)\.\d dBm or lower/);
 assert.ok(file.sheets.PROCEDURE.slice(2).every(row=>row[1]),'every step has its text');
}
{ // One run loses 1.5 % of its packets, one has a 3.5 s gap; both miss the limits for their own reason.
 const a=app(),b=board();a.start();a.play(3.2,b.next);
 b.lost=n=>n%200<3;a.play(600,b.next);b.lost=()=>false;
 const from=b.count+3000;b.paused=n=>n>=from&&n<from+35;a.play(603,b.next);b.paused=()=>false;a.play(604,b.next);
 const rows=runRows(a.files[0]);assert.deepEqual(rows.map(row=>row[11]),['FAIL','FAIL','PASS']);assert.equal(verdict(a.files[0]),'FAIL - 기준 미달 1, 2회차');
 near(rows[0][7],98.5,.05,'lost packets');assert.ok(rows[0][8]<1);near(rows[1][7],99.42,.03,'a silent rocket counts as lost packets');near(rows[1][8],3.6,.11,'gap');
}
{ // A stalled browser is no radio gap while the board kept receiving; a restarted board keeps its run.
 const a=app(),b=board();a.start();a.play(3.2,b.next);a.play(100,b.next);
 for(let i=0;i<40;i++)b.next();a.silence(3.9);a.play(100,b.next);
 b.fl_rx_frames=0;b.fl_rx_drop=0;a.play(396.5,b.next);a.play(1210,b.next);
 const [row]=runRows(a.files[0]);assert.equal(row[11],'PASS');assert.ok(row[8]<=.3,'gap '+row[8]);near(row[10],4,.11,'time without board data');near(row[4],6000,3,'received');
}
{ // Cancelling keeps finished runs, and nothing else. Closing the window lets the test go on.
 const a=app(),b=board();a.start();a.play(3.2,b.next);a.play(602,b.next);a.press('flashLinkReportClose');
 assert.equal(a.report().phase,'countdown');assert.match(a.toasts.at(-1),/계속됩니다/);assert.ok(a.el.flashLinkReportOverlay.classList.contains('hidden'));
 a.play(300,b.next);assert.equal(a.report().runs.length,2);assert.ok(a.el.flashLinkReportOverlay.classList.contains('hidden'),'a later run does not open the window again');
 a.press('flashLinkReportBtn');a.press('flashLinkReportCancel');a.finish();
 assert.equal(verdict(a.files[0]),'INCOMPLETE - 3회 중 1회만 측정');assert.equal(runRows(a.files[0]).length,1);assert.equal(a.files[0].sheets.SAMPLES.at(-1).at(-1),1);
 const early=app();early.start();early.play(30,board().next);early.press('flashLinkReportCancel');early.finish();assert.equal(early.files.length,0);assert.equal(early.report().phase,'idle');assert.match(early.toasts.at(-1),/취소했습니다/);
}
{ // Without the counters of a ground board nothing is judged.
 for(const [link,role] of [[()=>({rssi:null}),'ground'],[board().next,'avionics']]){
  const a=app();a.start();a.play(1812,link,{role});assert.match(verdict(a.files[0]),/^NOT MEASURED - /);assert.deepEqual(runRows(a.files[0]).map(row=>row[11]),['NOT MEASURED','NOT MEASURED','NOT MEASURED']);
 }
 const unplugged=app(),b=board();unplugged.start();unplugged.play(3.2,b.next);unplugged.play(590,b.next);unplugged.play(1220,()=>null);
 assert.equal(runRows(unplugged.files[0])[0][11],'FAIL','a pulled cable is no reception');
}
{ // Late timers of a background tab: the data starts and ends every run.
 const a=app(),b=board();a.start();a.play(1812,b.next,{timers:false});assert.equal(a.files.length,1);assert.equal(verdict(a.files[0]).slice(0,4),'PASS');for(const row of runRows(a.files[0]))assert.equal(row[2],600);
}
{ // The other missions keep their one-minute check, and a mission change does not alter a started capture.
 const a=app({single:false}),b=board();a.start();assert.equal(a.el.flashLinkReportText.textContent,'3초 후 60초 측정을 시작합니다. 지금부터 두 기기를 고정해 주세요.');assert.equal(a.el.flashLinkReportHint.attributes['data-i18n'],'settingsFlashLinkReportHint');
 a.play(3.2,b.next);assert.match(a.el.flashLinkReportStatus.textContent,/^REC \d+s$/);a.c.single=true;a.play(60.2,b.next);
 const [file]=a.files;assert.equal(file.order,'INFO,SUMMARY,SAMPLES,PROCEDURE,EVENT');near(file.sheets.SAMPLES.length,300,4,'five rows per second');assert.equal(file.sheets.SAMPLES[0].at(-1),'transport_online');
 assert.deepEqual([file.chart.chart1.yMin,file.chart.chart1.yMax,file.chart.chart3.yMax],[-110,-20,60]);assert.equal(file.sheets.INFO.find(row=>row.cells[0]==='Capture duration target').cells[1],'60 s');
 assert.equal(file.sheets.INFO.find(row=>row.cells[0]==='Target rate').cells[1],'50 Hz');
 const closed=app({single:false});closed.start();closed.play(10,board().next);closed.press('flashLinkReportClose');assert.equal(closed.report().phase,'idle','closing still cancels the short check');
}
console.log('FLASH7 link test: PASS (three 10-minute runs, 99 % and 3 s limits, stalled browser, board restart, background tab, cancel and close, unmeasured criteria, one-minute check of other missions)');
