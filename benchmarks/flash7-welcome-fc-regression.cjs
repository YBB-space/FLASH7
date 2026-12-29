const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
function sourceFunction(file,name){
 const source=fs.readFileSync(path.join(__dirname,'../scripts/',file),'utf8');
 const start=source.search(new RegExp('^    (?:async )?function '+name+'\\(', 'm'));
 assert.ok(start>=0,name+' exists');
 const tail=source.slice(start),next=tail.slice(1).search(/^    (?:async )?function /m);
 return next<0?tail:tail.slice(0,next+1);
}
function node(){const classes=new Set();return{hidden:false,disabled:false,textContent:'',dataset:{welcomeView:'flight'},style:{},
 classList:{contains:x=>classes.has(x),add:x=>classes.add(x),remove:x=>classes.delete(x),toggle:(x,on)=>on?classes.add(x):classes.delete(x)},
 setAttribute(k,v){this[k]=v;},focus(){}};}
(async()=>{
 let now=10000,entries=0,visible=true,searches=0;const state=node();
 const ids=new Map(['welcomeFcGuide','welcomeFlightBtn','welcomeEnterGroundBtn','welcomeSimConnectBtn','welcomeSimulationChoices'].map(id=>[id,node()]));
 const options=['flight','daq'].map(mode=>({...node(),dataset:{simulationMode:mode}}));
 const choices=ids.get('welcomeSimulationChoices');
 choices.hidden=true;choices.querySelector=()=>options[0];
 const screen=node();screen.querySelector=selector=>selector==='[data-welcome-state]'?state:null;
 screen.querySelectorAll=()=>options;
 const simulationStarts=[];
 const el={welcomeConnectScreen:screen,welcomeConnectStatus:node(),welcomeBoardSearchBtn:node(),welcomeBoardSearchLabel:node(),
  welcomeConnectDescription:node(),welcomeEnterGroundBtn:ids.get('welcomeEnterGroundBtn'),welcomeFcGuideStatus:node()};
 const c=vm.createContext({Date:{now:()=>now},el,document:{getElementById:id=>ids.get(id)},
  serialEnabled:true,serialConnected:false,serialConnectedRole:'ground',serialConnectBusy:false,serialSessionId:1,
  connOk:false,wsConnected:false,lastOkMs:now,latestTelemetry:{},DISCONNECT_GRACE_MS:3000,
  simEnabled:false,isReplayScreenActive:false,isReplayDataSourceActive:false,welcomeDashboardEntered:false,welcomeBoardSearchBusy:false,
  welcomeConnectCompleted:false,welcomeConnectionVerifiedAtMs:0,welcomeConnectAttempted:false,welcomeDiscoveryEpoch:0,
  uiSettings:{opMode:'flight',selectedMission:'araea_i'},BUILTIN_MISSION_PROFILES:{araea_i:{name:'ARAEA-I'}},normalizeSelectedMission:value=>value||'araea_i',window:{__flashSetActiveView:view=>assert.equal(view,'Dashboard')},
  setFlashLinkDisplayDataMode(){},saveSettings(){},applySettingsToUI(){},syncSimulationModeLabels(){},resetDaqMockState(){},
  setSimEnabled:on=>{c.simEnabled=on;simulationStarts.push(c.uiSettings.opMode);},
  wifiConnectStage:'idle',serialConnectStage:'idle',isMobileLayout:()=>false,isDesktopWelcomeLayout:()=>true,
  hideDisconnectOverlay(){},syncMobileGroundStationWaitOverlay(){},showToast(){},dismissTransientNotices(){},
  requestAnimationFrame(){entries++;},setWelcomeConnectVisible:on=>{visible=on;},
  closeSerialConnectWizard(){c.serialConnectStage='idle';},closeWifiConnectWizard(){c.wifiConnectStage='idle';},
  startWelcomeBoardSearch:async()=>{searches++;}});
 c.ensureGyroTerrain=()=>{};
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../scripts/ui/shared/dom-helpers.js'),'utf8')+fs.readFileSync(path.join(__dirname,'../scripts/ui/shared/welcome-screen.js'),'utf8'),c);
 for(const name of ['isVerifiedBoardTransportConnected','isSupportedBoardTelemetry','welcomeConnectedBoardRole','connectedBoardRoleLabel',
  'isWelcomeAvionicsConnected','isWelcomeConnectionReady','markWelcomeConnectionReady','clearWelcomeConnectionReady',
  'syncWelcomePrimaryAction','syncWelcomeConnectCopy','setWelcomeConnectStatus','syncWelcomeConnectScreen','enterWelcomeDashboard','handleWelcomePrimaryAction','startWelcomeSimulation']){
  vm.runInContext(sourceFunction('flash7-shell.js',name),c);
 }
 vm.runInContext(sourceFunction('flash7-views.js','normalizeFlashLinkRole'),c);
 c.syncWelcomeConnectScreen(false);assert.equal(el.welcomeBoardSearchLabel.textContent,'지상국 연결');
 assert.equal(c.enterWelcomeDashboard(),false);assert.equal(el.welcomeEnterGroundBtn.disabled,true);
 await c.handleWelcomePrimaryAction();assert.equal(searches,1);
 c.serialConnected=true;c.syncWelcomeConnectScreen(true);
 assert.equal(el.welcomeConnectStatus.textContent,'기기 찾는중');assert.equal(state.textContent,'SEARCHING');
 assert.equal(el.welcomeBoardSearchLabel.textContent,'FC 연결하기');assert.equal(c.welcomeDashboardEntered,false);
 await c.handleWelcomePrimaryAction();assert.equal(screen.dataset.welcomeView,'fc');assert.equal(ids.get('welcomeFcGuide').hidden,false);
 assert.equal(c.enterWelcomeDashboard(),true,'ground-only entry is explicitly available');assert.equal(visible,false);assert.equal(entries,1);
 c.welcomeDashboardEntered=false;visible=true;c.setWelcomeStartView('flight');
 c.recordWelcomeBoardLink({flash_link_role:'ground',fl_link:1,fl_remote_valid:0},'SER');c.syncWelcomeConnectScreen(true);
 assert.equal(c.welcomeDashboardEntered,false,'radio link without valid FC telemetry keeps waiting');
 c.recordWelcomeBoardLink({flash_link_role:'ground',fl_link:1,fl_remote_valid:1},'SER');c.syncWelcomeConnectScreen(true);
 assert.equal(c.welcomeDashboardEntered,true);assert.equal(visible,false);assert.equal(entries,2);
 c.syncWelcomeConnectScreen(true);assert.equal(entries,2,'repeated telemetry cannot re-enter');
 c.welcomeDashboardEntered=false;c.serialSessionId++;c.syncWelcomeConnectScreen(true);
 assert.equal(c.welcomeDashboardEntered,false,'a new USB session cannot reuse old remote validity');
 c.recordWelcomeBoardLink({flash_link_role:'ground',fl_link:1,fl_remote_valid:1},'SER');now+=3001;c.syncWelcomeConnectScreen(true);
 assert.equal(c.welcomeDashboardEntered,false,'expired FC evidence cannot trigger entry on a control-only link');
 c.serialEnabled=false;c.connOk=true;c.lastOkMs=now;
 c.recordWelcomeBoardLink({flash_link_role:'ground',flash_link_connected:1,flash_link_remote_valid:0},'WIFI');c.syncWelcomeConnectScreen(true);
 assert.equal(c.connectedBoardRoleLabel(),'지상국','Wi-Fi role comes from the full packet, not reduced latestTelemetry');
 assert.equal(c.welcomeDashboardEntered,false);
 c.recordWelcomeBoardLink({flash_link_role:'avionics'},'SIM');c.syncWelcomeConnectScreen(true);
 assert.equal(c.welcomeDashboardEntered,false,'simulation evidence cannot replace live board state');
 c.recordWelcomeBoardLink({fl_role:1,flash_link_connected:true,flash_link_remote_valid:true},'WIFI');c.syncWelcomeConnectScreen(true);
 assert.equal(c.welcomeDashboardEntered,true,'long-form and numeric-role telemetry support auto entry');
 c.welcomeDashboardEntered=false;c.serialEnabled=true;c.serialConnectedRole='avionics';c.syncWelcomeConnectScreen(true);
 assert.equal(c.welcomeDashboardEntered,true,'a directly connected verified avionics board enters automatically');
 c.welcomeDashboardEntered=false;c.simEnabled=true;c.syncWelcomeConnectScreen(true);
 assert.equal(c.welcomeDashboardEntered,false,'simulator entry remains separate');
 // Choosing a simulation prepares the home screen. Only the primary action
 // starts the selected simulator, even if a real board sends telemetry.
 c.simEnabled=false;c.serialConnected=false;c.connOk=false;visible=true;
 c.setWelcomeStartView('flight');
 c.setWelcomeSimulationChoicesVisible(true);
 assert.equal(screen.dataset.welcomeView,'flight');
 assert.equal(choices.hidden,false);
 c.selectWelcomeSimulation('daq');
 assert.equal(choices.hidden,true);
 assert.equal(screen.dataset.welcomeSimulation,'daq');
 assert.equal(ids.get('welcomeFlightBtn')['aria-pressed'],'true','Flight remains the active home tab after selecting a simulator');
 assert.equal(ids.get('welcomeSimConnectBtn')['aria-pressed'],undefined,'simulator chooser is an auxiliary control, not a navigation tab');
 assert.equal(el.welcomeConnectStatus.textContent,'연결 완료');
 assert.equal(el.welcomeConnectDescription.textContent,'ARAEA-I DAQ (시뮬)에 연결되었습니다.');
 assert.equal(state.textContent,'SIMULATION');
 assert.equal(el.welcomeBoardSearchLabel.textContent,'시작하기');
 assert.equal(c.simEnabled,false);
 assert.equal(c.uiSettings.opMode,'flight');
 assert.equal(simulationStarts.length,0);
 c.serialConnected=true;c.syncWelcomeConnectScreen(true);
 assert.equal(visible,true);assert.equal(c.welcomeDashboardEntered,false);
 c.serialConnected=false;c.selectWelcomeFlight();
 assert.equal(screen.dataset.welcomeSimulation,'daq','returning to Flight keeps the prepared simulation');
 assert.equal(el.welcomeConnectStatus.textContent,'연결 완료');
 assert.equal(el.welcomeBoardSearchLabel.textContent,'시작하기');
 c.clearWelcomeSimulation();
 assert.equal(screen.dataset.welcomeSimulation,'');
 assert.equal(el.welcomeBoardSearchLabel.textContent,'지상국 연결');
 for(const mode of ['flight','daq']){
   c.selectWelcomeSimulation(mode);
   assert.equal(c.simEnabled,false);
   await c.handleWelcomePrimaryAction();
   assert.equal(c.simEnabled,true);
   assert.equal(visible,false);
   assert.equal(simulationStarts.at(-1),mode);
   assert.equal(screen.dataset.welcomeSimulation,'');
   c.simEnabled=false;visible=true;
 }
 // The home preview moves the existing viewport and restores its original
 // location on entry, without animating the viewport itself.
 const parent={insertBefore(view,next){view.parentNode=this;view.nextSibling=next;}};
 const sibling={parentNode:parent};
 const mount={appendChild(view){view.parentNode=this;view.nextSibling=null;}};
 const viewport={...node(),parentNode:parent,nextSibling:sibling,
  getBoundingClientRect(){return this.parentNode===mount?{left:40,top:60,width:400,height:300}:{left:0,top:0,width:1200,height:800};},
  animate(){assert.fail("viewport must remain stationary");}};
 ids.set('welcomeVehicleMount',mount);el.gyro3dViewport=viewport;
 c.gyroRocketMeshKey='araea_i';c.gyroGl={loadedRocketKey:'araea_i',canvas:viewport,welcomeCamera:{}};
 c.gyroPitchDeg=c.gyroYawDeg=c.gyroRollDeg=0;c.renderGyroGl=()=>{};
 let animationTime=0;const animationFrames=[];c.performance={now:()=>animationTime};
 c.requestAnimationFrame=callback=>{animationFrames.push(callback);return animationFrames.length;};
 c.document.body=node();c.document.hidden=false;c.window.matchMedia=()=>({matches:false});
 let splitSyncs=0;c.syncDesktopSplitEntry=()=>{splitSyncs++;};
 let exitLayers=0;const fades=[];c.window.innerWidth=1200;
 const exitLayer={...node(),querySelectorAll:()=>[],querySelector:()=>null,remove(){exitLayers--;}};
 screen.cloneNode=()=>exitLayer;c.document.body.appendChild=layer=>{assert.equal(layer,exitLayer);exitLayers++;};
 const hud={...node(),animate(frames){fades.push(frames[0].opacity);}};
 viewport.parentElement={children:[viewport,hud]};
 c.selectWelcomeSimulation('flight');assert.equal(viewport.parentNode,mount);
 assert.equal(viewport.classList.contains('is-welcome-preview-mounted'),true);
 c.setWelcomeStartView('mission');assert.equal(viewport.parentNode,parent);
 c.setWelcomeStartView('flight');assert.equal(viewport.parentNode,mount);
 await c.handleWelcomePrimaryAction();
 assert.equal(c.simEnabled,true);assert.equal(viewport.parentNode,parent);assert.equal(viewport.nextSibling,sibling);
 assert.equal(c.document.body.classList.contains('welcome-vehicle-transition'),true);
 assert.equal(splitSyncs,0);assert.equal(animationFrames.length,1);
 assert.equal(exitLayers,1,'home text leaves through one temporary layer');assert.deepEqual(fades,[0],'dashboard controls fade in around the canvas');
 animationTime=400;animationFrames.shift()();assert.equal(animationFrames.length,1);
 animationTime=1050;animationFrames.shift()();assert.equal(animationFrames.length,0);
 assert.equal(viewport.classList.contains('is-welcome-preview-mounted'),false);
 assert.equal(c.document.body.classList.contains('welcome-vehicle-transition'),false);assert.equal(splitSyncs,1);
 assert.equal(exitLayers,0,'the temporary layer is always removed');
 console.log('FLASH7 welcome FC: PASS (ground-only state, ordered guide, optional entry, USB/Wi-Fi automatic FC entry, session/freshness isolation, simulator isolation)');
})().catch(error=>{console.error(error);process.exitCode=1;});
