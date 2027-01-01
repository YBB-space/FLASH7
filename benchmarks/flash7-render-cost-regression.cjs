/* Reading sizes and positions lays out the page, so live samples do it twice a second and everything else when it happens. */
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const read=file=>fs.readFileSync(path.join(__dirname,'../scripts',file),'utf8');
const pick=(file,names)=>names.map(name=>{
 const match=read(file).match(new RegExp('^    (?:async )?function '+name+'\\([\\s\\S]*?^    \\}\\n','m'));assert.ok(match,name+' exists');return match[0];
}).join('');
const reuse="const LAYOUT_REUSE_MS=500;let sampleRenderPass=false;globalThis.pass=on=>{sampleRenderPass=on;};globalThis.inPass=()=>sampleRenderPass;"+pick('flash7-core.js',['canReuseLayout']);
assert.match(read('flash7-core.js'),/const LAYOUT_REUSE_MS = 500;/);
const clock=()=>{const c={now:1000};return{c,performance:{now:()=>c.now}};};

// Chart sizes.
{
 const {c:time,performance}=clock();let box={width:300,height:200},reads=0;
 const parent={getBoundingClientRect:()=>box},canvas={dataset:{},style:{},parentElement:parent,offsetParent:parent,getBoundingClientRect:()=>{reads++;return box;},getContext:()=>({setTransform(){}})};
 const c=vm.createContext({performance,window:{devicePixelRatio:2},getComputedStyle:()=>({paddingLeft:'0',paddingRight:'0'})});vm.runInContext(reuse+pick('flash7-charts-replay.js',['measureCanvas','ensureCanvasSize']),c);
 const size=()=>{const s=c.ensureCanvasSize(canvas);return s&&[s.w,s.h];};
 c.pass(true);assert.deepEqual(size(),[300,200]);assert.equal(canvas.width,600);for(let i=0;i<20;i++){time.now+=20;size();}assert.equal(reads,1,'samples share one reading');
 box={width:500,height:260};time.now+=100;assert.deepEqual(size(),[500,260],'and read again after half a second');assert.equal(reads,2);assert.equal(canvas.width,1000);
 box={width:320,height:240};c.pass(false);assert.deepEqual(size(),[320,240],'a resize or a page change reads at once');
 box={width:0,height:0};assert.equal(size(),null);c.pass(true);reads=0;for(let i=0;i<10;i++)assert.equal(size(),null);assert.equal(reads,0,'a hidden chart costs nothing either');
 box={width:320,height:240};c.pass(false);assert.deepEqual(size(),[320,240],'and is drawn as soon as its page opens');c.pass(true);c.window.devicePixelRatio=1;size();assert.equal(canvas.width,320,'a new zoom counts at once');
}

// The pass ends with the sample, also after an error, and a replay jump is none.
{
 const c=vm.createContext({});vm.runInContext(reuse+'globalThis.seen=[];function processIncomingSample(data){seen.push(sampleRenderPass);if(data==="bad")throw new Error("x");}'+pick('flash7-telemetry.js',['onIncomingSample']),c);
 c.onIncomingSample({},'WS');c.onIncomingSample({},'REPLAY',{forceUi:true});assert.throws(()=>c.onIncomingSample('bad','WS'));assert.deepEqual([...c.seen],[true,false,true]);assert.equal(c.inPass(),false);
}

// The small preview chart is drawn with the charts, not with every status text.
{
 let drawn=0,online=true;const c=vm.createContext({lastMobilePreviewOnline:null,isDeviceUiOnline:()=>online,document:{documentElement:{classList:{toggle(){}}}},simEnabled:false,isReplayDataSourceActive:false,scheduleOfflineGyroDefaultPreview(){},renderMobileChartPreview(){drawn++;}});
 vm.runInContext(reuse+pick('flash7-views.js',['syncMobilePreviewConnectionState']),c);const sync=()=>c.syncMobilePreviewConnectionState();
 c.pass(true);sync();assert.equal(drawn,1);for(let i=0;i<9;i++)sync();assert.equal(drawn,1);online=false;sync();assert.equal(drawn,2,'a lost link shows at once');c.pass(false);sync();assert.equal(drawn,3);
 assert.match(pick('flash7-charts-replay.js',['redrawCharts']),/renderMobileChartPreview\(\);/);
}

// ABORT button.
{
 const {c:time,performance}=clock();let placed=0,single=true,flying=false;const row={hidden:true};const names=new Set(),text={textContent:''},button={classList:{contains:n=>names.has(n),toggle:(n,on)=>on?names.add(n):names.delete(n)},querySelector:()=>text,setAttribute(){}};
 const c=vm.createContext({performance,el:{desktopNavAbortBtn:button,abortBtn:{disabled:false},controlCenterEndSequenceBtn:row},confirmOverlayEl:null,missionStandbyUiActive:false,virtualMissionActive:false,sequenceActive:true,currentSt:1,localTplusActive:false,tplusUiActive:false,
  isFirmwareSequenceRunningState:()=>false,isAraeaSimulationRunning:()=>false,isFirmwareTplusState:()=>false,isSingleStageMission:()=>single,hasRocketLeftPad:()=>flying,count:()=>{placed++;}});
 const source=read('ui/desktop/layout.js').match(/^    function updateDesktopNavAbortButton\([\s\S]*?^    \}\n/m)[0];
 vm.runInContext(reuse+'let desktopNavAbortPlacedMs=-Infinity;function positionDesktopNavAbortButton(){desktopNavAbortPlacedMs=performance.now();count();}'+source,c);
 const update=()=>c.updateDesktopNavAbortButton();c.pass(true);update();assert.equal(placed,1,'placed when it appears');for(let i=0;i<20;i++){time.now+=20;update();}assert.equal(placed,1);time.now+=120;update();assert.equal(placed,2,'checked twice a second');
 c.tplusUiActive=true;update();assert.equal(text.textContent,'END SEQUENCE');assert.equal(placed,3,'the longer caption needs a new place');c.pass(false);update();assert.equal(placed,4);
 c.pass(true);c.sequenceActive=c.tplusUiActive=false;update();assert.equal(names.has('is-visible'),false);assert.equal(placed,4);c.sequenceActive=true;update();assert.equal(placed,5);
 // In flight a one-stage rocket has nothing to stop: the button goes, the control centre row comes.
 const shown=()=>{update();return [names.has('is-visible'),!row.hidden];};assert.deepEqual(shown(),[true,false]);flying=true;assert.deepEqual(shown(),[false,true]);
 single=false;assert.deepEqual(shown(),[true,false],'two-stage missions keep the button');single=true;flying=false;assert.deepEqual(shown(),[true,false],'and it is back for the next countdown');
 flying=true;c.sequenceActive=false;assert.deepEqual(shown(),[false,false],'nothing runs, nothing to end');
}

console.log('FLASH7 render cost: PASS (chart sizes, sample pass, preview chart, ABORT place)');
