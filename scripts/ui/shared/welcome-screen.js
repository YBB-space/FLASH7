/* Start views reuse the existing mission and replay controls without modal shells. */
let welcomeMissionSettingsState=null;
let welcomeReplayPickerState=null;
let welcomeSimulationMode=null;
let welcomeVehiclePortal=null;
let welcomeVehicleTransition=null;
const welcomeConnectionSurfaces=new Map();
let welcomeBoardLink=null;
function recordWelcomeBoardLink(data,source){
  if(!data || !["SER","WS","WIFI"].includes(source)) return;
  welcomeBoardLink={
    role:normalizeFlashLinkRole(data.flash_link_role ?? data.fl_role ?? data.fl_role_code ?? (source==="SER" ? serialConnectedRole : "avionics")),
    linked:Number(data.fl_link ?? data.flash_link_connected ?? 0)===1,
    remoteValid:Number(data.fl_remote_valid ?? data.flash_link_remote_valid ?? 0)===1,
    source,session:serialSessionId,receivedAt:Date.now()
  };
}
function currentWelcomeBoardLink(){
  const link=welcomeBoardLink;
  if(!link || Date.now()-link.receivedAt>DISCONNECT_GRACE_MS) return null;
  if(serialEnabled ? link.source!=="SER" || link.session!==serialSessionId : link.source==="SER") return null;
  return link;
}
function isWelcomeStartVisible(){return !!el.welcomeConnectScreen && !el.welcomeConnectScreen.classList.contains("hidden");}
function mountWelcomeConnectionSurface(node){
  if(!isWelcomeStartVisible() || !["connectMethodOverlay","wifiConnectOverlay","serialConnectOverlay"].includes(node.id)) return false;
  if(!welcomeConnectionSurfaces.has(node)) welcomeConnectionSurfaces.set(node,{parent:node.parentNode,next:node.nextSibling});
  el.welcomeConnectScreen.appendChild(node);
  return true;
}
function releaseWelcomeConnectionSurface(node){
  const origin=welcomeConnectionSurfaces.get(node);
  if(!origin) return;
  if(origin.parent) origin.parent.insertBefore(node,origin.next && origin.next.parentNode===origin.parent ? origin.next : null);
  welcomeConnectionSurfaces.delete(node);
}
function setWelcomeStartView(view){
  const root=el.welcomeConnectScreen;
  if(!root) return;
  const next=["flight","replay","mission","fc"].includes(view) ? view : "flight";
  setWelcomeSimulationChoicesVisible(false,false);
  root.dataset.welcomeView=next;
  if(next!=="mission" && welcomeMissionSettingsState) finishWelcomeMissionSettings();
  if(next!=="replay" && welcomeReplayPickerState) setReplayDataPickerVisible(false);
  for(const [id,name] of [["welcomeReplayPane","replay"],["welcomeMissionPane","mission"],["welcomeFcGuide","fc"]]){
    const node=document.getElementById(id);if(node) node.hidden=next!==name;
  }
  for(const [id,name] of [["welcomeFlightBtn","flight"],["welcomeReplayBtn","replay"]]){
    const node=document.getElementById(id);
    if(node) node.setAttribute("aria-pressed",String(next===name));
  }
  const mission=document.getElementById("welcomeMissionBtn");
  if(mission) mission.setAttribute("aria-expanded",String(next==="mission"));
  el.welcomeBoardSearchBtn?.setAttribute("aria-expanded",String(next==="fc"));
  if(next==="flight" && welcomeSimulationMode) syncWelcomePrimaryAction();
  syncWelcomeVehiclePreview();
  // Fetch the launch-site ground while the home screen is open so entry does not wait for it.
  if(welcomeSimulationMode==="flight") ensureGyroTerrain();
}
function restoreWelcomeVehiclePreview(){
  const viewport=el.gyro3dViewport;
  if(!viewport || !welcomeVehiclePortal) return;
  const {parent,next}=welcomeVehiclePortal;
  welcomeVehiclePortal=null;
  parent.insertBefore(viewport,next?.parentNode===parent?next:null);
  viewport.classList.remove("is-welcome-preview-mounted");
}
function syncWelcomeVehiclePreview(){
  const viewport=el.gyro3dViewport;
  if(!viewport) return;
  const root=el.welcomeConnectScreen;
  const mount=document.getElementById("welcomeVehicleMount");
  const visible=!!welcomeSimulationMode && root?.dataset.welcomeView==="flight" && isWelcomeStartVisible();
  if(!visible || !mount){
    restoreWelcomeVehiclePreview();
    return;
  }
  const status=document.getElementById("welcomeVehicleModelStatus");
  if(!gyroGl){
    if(status) status.textContent="3D 모델을 표시할 수 없습니다.";
    return;
  }
  if(!welcomeVehiclePortal){
    welcomeVehiclePortal={parent:viewport.parentNode,next:viewport.nextSibling};
    mount.appendChild(viewport);
    viewport.classList.add("is-welcome-preview-mounted");
  }
  renderGyroGl(gyroPitchDeg,gyroYawDeg,gyroRollDeg);
}
// A detached copy keeps the home text on screen while the live welcome state resets.
function createWelcomeExitLayer(){
  const layer=el.welcomeConnectScreen.cloneNode(true);
  layer.classList.add("is-leaving");
  layer.setAttribute("aria-hidden","true");
  layer.inert=true;
  for(const field of layer.querySelectorAll("[name]")) field.removeAttribute("name");
  const picture=layer.querySelector("canvas");
  if(picture){
    // WebGL contents only survive until the next composite, so draw and copy together.
    renderGyroGl(gyroPitchDeg,gyroYawDeg,gyroRollDeg);
    picture.width=gyroGl.canvas.width;picture.height=gyroGl.canvas.height;
    picture.getContext("2d")?.drawImage(gyroGl.canvas,0,0);
  }
  return layer;
}
function fadeInAroundVehicle(canvas){
  for(let node=canvas;node.parentElement && node!==document.body;node=node.parentElement){
    for(const sibling of node.parentElement.children){
      if(sibling!==node && !sibling.classList.contains("is-leaving")){
        sibling.animate([{opacity:0,offset:0}],{duration:600,delay:400,easing:"ease-out",fill:"backwards"});
      }
    }
  }
}
function enterWelcomeSimulationWithPreview(mode){
  const viewport=el.gyro3dViewport;
  if(mode!=="flight" || !welcomeVehiclePortal || !viewport || !gyroGl ||
     gyroGl.loadedRocketKey!==gyroRocketMeshKey || !gyroGl.welcomeCamera || document.hidden ||
     window.matchMedia("(prefers-reduced-motion: reduce)").matches){
    startWelcomeSimulation(mode);
    return;
  }
  if(welcomeVehicleTransition) return;
  const from=gyroGl.canvas.getBoundingClientRect();
  if(!from.width || !from.height){
    startWelcomeSimulation(mode);
    return;
  }
  const body=document.body;
  body.classList.add("welcome-vehicle-transition");
  const transition={from,camera:gyroGl.welcomeCamera,startedAt:performance.now(),duration:1050};
  welcomeVehicleTransition=transition;
  const exitLayer=createWelcomeExitLayer();
  const finish=()=>{
    welcomeVehicleTransition=null;
    exitLayer.remove();
    body.classList.remove("welcome-vehicle-transition");
    syncDesktopSplitEntry();
    document.getElementById("desktopSplitEntry")?.animate([{opacity:0,offset:0}],{duration:300,easing:"ease-out"});
  };
  const draw=()=>{
    if(welcomeVehicleTransition!==transition) return;
    try{
      const done=document.hidden || !simEnabled || performance.now()-transition.startedAt>=transition.duration;
      if(done) welcomeVehicleTransition=null;
      renderGyroGl(gyroPitchDeg,gyroYawDeg,gyroRollDeg);
      if(done) finish();
      else requestAnimationFrame(draw);
    }catch(error){
      finish();
      throw error;
    }
  };
  try{
    startWelcomeSimulation(mode);
    const to=gyroGl.canvas.getBoundingClientRect();
    // Mobile opens on another panel: dissolve the whole home picture there instead.
    if(!to.width || !to.height || to.left>=window.innerWidth) exitLayer.classList.add("is-covering");
    else fadeInAroundVehicle(gyroGl.canvas);
    body.appendChild(exitLayer);
    transition.startedAt=performance.now();
  }catch(error){
    finish();
    throw error;
  }
  draw();
}

function openWelcomeFcGuide(){
  if(!isWelcomeStartVisible() || !isWelcomeConnectionReady()) return;
  setWelcomeStartView("fc");
  el.welcomeEnterGroundBtn?.focus({preventScroll:true});
}
function setWelcomeSimulationChoicesVisible(visible,focus=true){
  const choices=document.getElementById("welcomeSimulationChoices");
  const trigger=document.getElementById("welcomeSimConnectBtn");
  if(!choices || !trigger) return;
  choices.hidden=!visible;
  trigger.setAttribute("aria-expanded",String(visible));
  if(focus && isWelcomeStartVisible()){
    const target=visible ? choices.querySelector('[aria-pressed="true"]') || choices.querySelector('button') : trigger;
    target?.focus({preventScroll:true});
  }
}
function setWelcomeSimulationMode(mode){
  welcomeSimulationMode=mode;
  const root=el.welcomeConnectScreen;
  if(!root) return;
  root.dataset.welcomeSimulation=mode || "";
  const label=root.querySelector("[data-welcome-readiness-label]");
  if(label) label.textContent=mode?"시뮬레이션 준비":"비행 준비";
  const title=root.querySelector("[data-welcome-simulation-title]");
  if(title) title.textContent=mode==="daq"?"DAQ":"FLIGHT";
  const details=root.querySelector("[data-welcome-simulation-details]");
  if(details) details.textContent=mode==="daq"?"추진기관 · 센서 계측":"고도 · 자세 · 비행 시퀀스";
  for(const button of root.querySelectorAll("[data-simulation-mode]")){
    button.setAttribute("aria-pressed",String(button.dataset.simulationMode===mode));
  }
  if(!mode) restoreWelcomeVehiclePreview();
}
function selectWelcomeSimulation(mode){
  if(!isWelcomeStartVisible() || welcomeBoardSearchBusy || !["flight","daq"].includes(mode)) return;
  welcomeDiscoveryEpoch++;
  setWelcomeSimulationMode(mode);
  setWelcomeStartView("flight");
  setWelcomeConnectStatus("connected","연결 완료");
  el.welcomeBoardSearchBtn?.focus({preventScroll:true});
}
function selectWelcomeFlight(){
  setWelcomeStartView("flight");
  if(welcomeSimulationMode){
    setWelcomeConnectStatus("connected","연결 완료");
    document.getElementById("welcomeFlightBtn")?.focus({preventScroll:true});
    return;
  }
  if(uiSettings && !isVerifiedBoardTransportConnected()){
    uiSettings.opMode="flight";setFlashLinkDisplayDataMode("flight");saveSettings();applySettingsToUI();
  }
  document.getElementById("welcomeFlightBtn")?.focus({preventScroll:true});
}
function clearWelcomeSimulation(){
  setWelcomeSimulationMode(null);
  selectWelcomeFlight();
  syncWelcomeConnectScreen(isVerifiedBoardTransportConnected());
}
function openWelcomeMissionSettings(){
  if(!isWelcomeStartVisible() || welcomeBoardSearchBusy) return;
  setWelcomeStartView("mission");
  if(welcomeMissionSettingsState) return;
  const node=document.querySelector('.settings-panel[data-panel="sequence"]');
  const mount=document.getElementById("welcomeMissionMount");
  if(!node || !mount) return;
  welcomeMissionSettingsState={node,parent:node.parentNode,next:node.nextSibling,active:node.classList.contains("active")};
  mount.appendChild(node);node.classList.add("active");
  const note=document.getElementById("welcomeMissionNote");
  if(note) note.textContent="미션 선택은 자동으로 저장됩니다. 연결 전 설정은 이 기기에 저장되며, 보드 적용은 연결 후 확인해 주세요.";
  requestAnimationFrame(()=>{if(welcomeMissionSettingsState) el.missionProfileSelect?.focus({preventScroll:true});});
}
function finishWelcomeMissionSettings(){
  const state=welcomeMissionSettingsState;
  if(!state) return;
  welcomeMissionSettingsState=null;
  if(state.next && state.next.parentNode===state.parent) state.parent.insertBefore(state.node,state.next);
  else state.parent.appendChild(state.node);
  state.node.classList.toggle("active",state.active);
  if(el.welcomeConnectScreen.dataset.welcomeView==="mission"){
    setWelcomeStartView("flight");document.getElementById("welcomeMissionBtn")?.focus({preventScroll:true});
  }
}
function mountWelcomeReplayPicker(){
  if(!isWelcomeStartVisible()) return false;
  setWelcomeStartView("replay");
  if(welcomeReplayPickerState) return true;
  const node=el.replayDataPickerOverlay,mount=document.getElementById("welcomeReplayMount");
  if(!node || !mount) return false;
  const dialog=node.querySelector('[role="dialog"]');
  welcomeReplayPickerState={node,parent:node.parentNode,next:node.nextSibling,style:node.getAttribute("style"),dialog,role:dialog?.getAttribute("role"),modal:dialog?.getAttribute("aria-modal")};
  mount.appendChild(node);node.classList.add("is-welcome-inline");
  if(dialog){dialog.setAttribute("role","region");dialog.removeAttribute("aria-modal");}
  return true;
}
function unmountWelcomeReplayPicker(){
  const state=welcomeReplayPickerState;
  if(!state) return;
  welcomeReplayPickerState=null;
  state.node.classList.remove("is-welcome-inline");
  if(state.style==null) state.node.removeAttribute("style");else state.node.setAttribute("style",state.style);
  state.node.style.setProperty("display","none","important");
  if(state.next && state.next.parentNode===state.parent) state.parent.insertBefore(state.node,state.next);
  else state.parent.appendChild(state.node);
  if(state.dialog){
    for(const [key,value] of [["role",state.role],["aria-modal",state.modal]]){
      if(value==null) state.dialog.removeAttribute(key);else state.dialog.setAttribute(key,value);
    }
  }
  if(el.welcomeConnectScreen.dataset.welcomeView==="replay"){
    setWelcomeStartView("flight");if(isWelcomeStartVisible()) document.getElementById("welcomeReplayBtn")?.focus({preventScroll:true});
  }
}
function isWelcomeMissionLocalEdit(){return !!welcomeMissionSettingsState && !simEnabled && !isVerifiedBoardTransportConnected();}
function acknowledgeWelcomeMissionLocalSave(){
  if(!isWelcomeMissionLocalEdit()) return false;
  const note=document.getElementById("welcomeMissionNote");
  if(note) note.textContent="이 기기에 저장했습니다. 보드 적용은 기체 연결 후 설정에서 확인해 주세요.";
  return true;
}
