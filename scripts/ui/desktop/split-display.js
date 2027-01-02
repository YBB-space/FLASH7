/* Standalone companion: only receives display snapshots, never connects to a board. */
const SPLIT_DISPLAY_HISTORY_LIMIT = 600;
function chooseSplitDisplayOffer(offers,session,peer){
  const matching=offers.filter(offer=>offer.session===session);
  return matching.find(offer=>offer.instance===peer) ||
    (matching.length===1 ? matching[0] : (!matching.length && offers.length===1 ? offers[0] : null));
}
function createSplitMissionTimeline(root){
  const items=Array.from(root.querySelectorAll("[data-sequence-step]"));
  const current=root.querySelector("#splitSequenceCurrent"),counter=root.querySelector("#splitSequenceStep");
  const initialKeys=items.filter(item=>!item.hidden).map(item=>item.dataset.sequenceStep);
  return function(payload){
    const keys=Array.isArray(payload?.steps) ? payload.steps : initialKeys;
    const visible=items.filter(item=>keys.includes(item.dataset.sequenceStep));
    const active=visible.findIndex(item=>item.dataset.sequenceStep===payload?.active);
    root.classList.toggle("is-waiting",active<0);
    root.style.setProperty("--sequence-steps",String(Math.max(1,visible.length)));
    const progress=Number(payload?.progress);
    root.style.setProperty("--sequence-progress",String(active<0 ? 0 : Math.max(0,Math.min(1,Number.isFinite(progress) ? progress : active/Math.max(1,visible.length-1)))));
    current.textContent=active<0 ? "수신 대기" : visible[active].textContent.trim();
    counter.textContent=(active<0 ? "--" : String(active+1).padStart(2,"0"))+" / "+String(visible.length).padStart(2,"0");
    items.forEach(item=>{
      const index=visible.indexOf(item);
      item.hidden=index<0;
      item.classList.toggle("is-active",active>=0 && index===active);
      item.classList.toggle("is-passed",active>=0 && index>=0 && index<active);
      if(active>=0 && index===active) item.setAttribute("aria-current","step");
      else item.removeAttribute("aria-current");
    });
  };
}
// RECOVERY panel. It only shows the flight record that the main screen keeps.
function createSplitRecoveryPanel(root){
  const nodes = {};
  root.querySelectorAll("[data-flight-record]").forEach(node=>{ nodes[node.dataset.flightRecord] = node; });
  const known = value=>typeof value === "number" && Number.isFinite(value);
  const number = (value, digits = 0)=>known(value)
    ? value.toLocaleString("en-US", {minimumFractionDigits:digits,maximumFractionDigits:digits}) : "--";
  const directions = ["북","북동","동","남동","남","남서","서","북서"];
  const write = (key, text)=>{ if(nodes[key].textContent !== text) nodes[key].textContent = text; };
  function writeOutput(key, output){
    const near = output?.approximate ? "약 " : "";
    write(key, !output ? "--" : known(output.seconds) ? near + "T+" + number(output.seconds,output.seconds < 100 ? 1 : 0) + " s" : "출력됨");
    write(key + "Note", known(output?.altitudeM) ? near + number(output.altitudeM) + " m" : "");
  }
  return function(payload, singleStage){
    const record = payload || {}, descent = {fast:"하강 속도 빠름",slow:"하강 속도 느림"}[record.descentWarning], far = record.distanceM >= 1000;
    const warning = descent || (record.mainTooHigh && !record.landed ? "Main 출력 고도 높음" : "");
    write("state", warning || (record.landed ? "착륙" : record.inFlight ? "비행 중" : "비행 전"));
    root.classList.toggle("is-warning", !!warning);
    nodes.descentCell.classList.toggle("is-outside", !!descent);
    nodes.secondCell.classList.toggle("is-outside", !!record.mainTooHigh);
    write("altitude", number(record.peakAltitudeM));
    write("altitudeNote", known(record.peakAltitudeM) ? number(record.peakAltitudeM / .3048) + " ft" : "");
    write("speed", number(record.peakSpeedMps));
    write("speedNote", known(record.peakMach) ? "Mach " + number(record.peakMach,2) : "");
    // Two-stage missions separate first and eject second, as their sequence says.
    write("firstName", singleStage ? "DROGUE" : "SEPARATION");
    write("secondName", singleStage ? "MAIN" : "EJECTION");
    writeOutput("first", record.drogue);
    writeOutput("second", record.main);
    write("descent", number(record.descentMps,1));
    // Both limits are always there; the one that applies now is brighter. Two-stage missions have none.
    nodes.limits.hidden = !singleStage;
    nodes.drogueLimit.classList.toggle("is-current", known(record.descentMps) && !record.main);
    nodes.mainLimit.classList.toggle("is-current", known(record.descentMps) && !!record.main);
    write("distance", far ? number(record.distanceM / 1000,2) : number(record.distanceM));
    write("distanceUnit", far ? "km" : "m");
    write("distanceNote", known(record.bearingDeg)
      ? (record.positionOld ? "마지막 위치 · " : "") + directions[Math.round(record.bearingDeg / 45) % 8] + " " + Math.round(record.bearingDeg) % 360 + "°"
      : record.inFlight ? (record.launchPointKnown ? "GPS 대기" : "발사 위치 없음") : "");
  };
}

(function(){
  "use strict";
  const wait = document.getElementById("splitDisplayWait");
  const write = (id, text)=>{ document.getElementById(id).textContent = text; };
  const updateTimeline=createSplitMissionTimeline(document.getElementById("splitDisplaySequence"));
  let session = new URLSearchParams(window.location.hash.slice(1)).get("session") || "";
  if(!/^[a-f0-9]{32}$/.test(session)) session="";
  const history = {altitude:[],speed:[],gforce:[],x:[],y:[],z:[],time:[]};
  const linkQuality = {metric:"rssi",samples:[],current:{},singleStage:false};
  const updateRecovery = createSplitRecoveryPanel(document.getElementById("splitRecovery"));
  let link, discovery, heartbeat, lastSeen = 0, lastSample = 0, activeStage = 0, peer = null, expectedHost=null, live = false, disposed = false;
  let disconnectedAt=Date.now();
  const offers=new Map();
  const format = (value, digits)=>typeof value === "number" && Number.isFinite(value) ? value.toFixed(digits) : "--";
  function draw(){
    drawCameraTelemetryChart(document.getElementById("splitDisplayAltitudeChart"), [
      {source:history.altitude,color:CAMERA_CHART_COLORS.altitude,scaleGroup:"altitude",unit:"m",minSpan:2},
      {source:history.speed,color:CAMERA_CHART_COLORS.speed,scaleGroup:"speed",unit:"m/s",minSpan:1,zeroFloor:true}
    ], {times:history.time});
    drawCameraTelemetryChart(document.getElementById("splitDisplayDynamicsChart"), [
      {source:history.gforce,color:CAMERA_CHART_COLORS.gforce,scaleGroup:"gforce",unit:"g",minSpan:.5,zeroFloor:true,focusRange:true},
      ...["x","y","z"].map(axis=>({source:history[axis],color:CAMERA_CHART_COLORS["gyro"+axis.toUpperCase()],scaleGroup:"gyro",unit:"°/s",minSpan:10,symmetric:true,focusRange:true}))
    ], {detail:cameraTelemetryChartView.range === "detail",times:history.time});
    const colors = {rssi:"#8faa9a",loss:"#b68f8b",hz:"#92aec1"};
    const now = Date.now();
    linkQuality.samples = linkQuality.samples.filter(sample=>sample.time >= now-30000).slice(-162);
    const definition = Object.assign({},getFlashLinkChartDefinition(linkQuality.metric,linkQuality.samples,linkQuality.singleStage),{color:colors[linkQuality.metric]});
    const value = document.getElementById("splitLink1Value");
    drawFlashLinkQualityChartTarget(document.getElementById("splitLink1Chart"),value,linkQuality.samples,definition,now,{fontSize:10,compact:true});
    value.textContent = formatFlashLinkChartValue(linkQuality.current[linkQuality.metric],definition);
  }
  const releaseChartControls = bindCameraChartControls(draw);
  const attitudeView = window.Flash7.attitudeView.create(document.getElementById("splitAttitudeView"));
  const redraw = ()=>{ draw();attitudeView.redraw(); };
  const qualityRoot = document.querySelector(".split-monitor-systems");
  function chooseLinkMetric(event){
    const button = event.target.closest("[data-split-link-metric]");
    if(!button || !qualityRoot.contains(button)) return;
    const panel = button.closest("[data-split-quality-stage]");
    linkQuality.metric = button.dataset.splitLinkMetric;
    panel.querySelectorAll("[data-split-link-metric]").forEach(item=>{
      const active = item === button;
      item.classList.toggle("is-active",active);item.setAttribute("aria-pressed",String(active));
    });
    draw();
  }
  qualityRoot.addEventListener("click",chooseLinkMetric);
  function applyLinkQuality(payload){
    if(!payload || !Array.isArray(payload.stages)) return;
    const finite = value=>typeof value === "number" && Number.isFinite(value) ? value : null;
    const normalize = sample=>({time:finite(sample.time),rssi:finite(sample.rssi),loss:finite(sample.loss),hz:finite(sample.hz)});
    const stage = payload.stages.find(stage=>stage.stageId === 1);
    if(!stage) return;
    const quality = linkQuality;
    if(Array.isArray(stage.samples)) quality.samples = stage.samples.slice(-162).map(normalize).filter(sample=>sample.time > 0);
    const sample = normalize(stage);
    const fresh = stage.available && sample.time > 0 && Date.now()-sample.time <= 6000;
    quality.current = fresh ? sample : {};
    if(fresh){
      const last = quality.samples[quality.samples.length-1];
      if(last && last.time === sample.time) Object.assign(last,sample);
      else if(!last || sample.time > last.time) quality.samples.push(sample);
    }
    write("splitLink1Rssi",format(quality.current.rssi,0));
    write("splitLink1Loss",format(quality.current.loss,1));
    write("splitLink1Rate",format(quality.current.hz,0));
  }

  // The two ejection outputs of ARAEA-I (ARAEA_PYRO in flash7-shell.js), from the text of readPyroDisplay. ON means
  // that the output was on since the last start, so it stays without a connection. OFF is then unknown.
  let lastPyro = null;
  function applyPyroOutputs(pyro, connected){
    lastPyro = pyro;
    const outputs = (pyro || "--").split(", "), other = !connected || outputs[0] === "--" ? "--" : outputs[0] === "ERROR" ? "ERR" : "OFF";
    for(const [id,channel] of [["splitQuickDroguePyro","CH2"],["splitQuickMainPyro","CH3"]]){
      const state = outputs.includes(channel) ? "ON" : other;
      const chip = document.getElementById(id).parentNode;
      write(id, state);
      chip.classList.toggle("is-on", state === "ON");
      chip.classList.toggle("is-error", state === "ERR");
    }
  }
  // "OFF (BOARD ON)": the switch and, smaller, why ARM is on all the same.
  function applyArm(arm, locked){
    const [value, note = ""] = (arm || "--").split(/ (?=\()/);
    write("splitQuickArm", value);
    write("splitQuickArmNote", locked ? "(LOCK ON)" : note);
  }
  // Only two-stage missions have a separation step. With one stage the panels name the rocket instead of a stage.
  function applyMissionStages(snapshot){
    const steps = snapshot.timeline?.steps, single = Array.isArray(steps) && steps.length > 0 && !steps.includes("separation");
    linkQuality.singleStage = single;
    write("splitDisplayStage", single ? "DISPLAY 02" : "STAGE " + snapshot.stageId + " · DISPLAY 02");
    write("splitLinkStage", single ? "ROCKET" : "STAGE 1");
    // One stage: the app does not fire the motor, and the header shows the two ejection outputs by name.
    document.getElementById("splitQuickData").classList.toggle("is-two-stage", !single);
  }
  function apply(snapshot){
    if(!snapshot || !Array.isArray(snapshot.gyro)) return;
    write("splitDisplayConnection", snapshot.connected ? "연결됨 · " + (snapshot.source || "LIVE") : "텔레메트리 연결 대기");
    write("splitDisplayMission", snapshot.mission || "FLASH7 MISSION");
    document.getElementById("splitDisplayMission").title = snapshot.mission || "FLASH7 MISSION";
    applyMissionStages(snapshot);
    write("splitDisplayState", snapshot.state || "--");
    write("splitDisplayCountdown", snapshot.countdown || "T- 00:00");
    updateTimeline(snapshot.timeline);
    write("splitDisplayAltitude", format(snapshot.altitude,1));
    write("splitDisplaySpeed", format(snapshot.speed,1));
    write("splitDisplayMach", typeof snapshot.mach === "number" ? "Mach " + format(snapshot.mach,2) : "");
    write("splitDisplayGforce", format(snapshot.gforce,2));write("splitDisplayTotalG", format(snapshot.gforce,2));
    const quick = snapshot.quick || {};
    write("splitQuickConnectionText",quick.connection || "DISCONNECTED");
    document.getElementById("splitQuickConnection").classList.toggle("is-connected",!!snapshot.connected);
    write("splitQuickChip",quick.chip || "--°C");write("splitQuickPower",quick.power || "N");
    write("splitQuickStorage",quick.storage || "--");
    write("splitQuickDelay",format(quick.delaySeconds,2));write("splitQuickPyro",quick.pyro || "--");
    applyArm(quick.arm, quick.armLocked);
    applyPyroOutputs(quick.pyro, !!snapshot.connected);
    ["X","Y","Z"].forEach((axis,index)=>write("splitQuickAttitude"+axis,format(quick.attitude?.[index],1)));
    attitudeView.update(quick.attitude, {elevation:!!snapshot.simulation, stale:!snapshot.connected});
    applyLinkQuality(snapshot.linkQuality);
    updateRecovery(snapshot.flightRecord, linkQuality.singleStage);
    ["X","Y","Z"].forEach((axis,index)=>write("splitDisplayGyro"+axis,format(snapshot.gyro[index],1)));
    if(activeStage !== snapshot.stageId){
      Object.values(history).forEach(values=>{ values.length = 0; });
      activeStage = snapshot.stageId;lastSample = 0;
    }
    if(snapshot.receivedAt && snapshot.receivedAt !== lastSample){
      const values = [snapshot.altitude,snapshot.speed,snapshot.gforce,...snapshot.gyro,snapshot.receivedAt];
      Object.keys(history).forEach((key,index)=>{
        history[key].push(snapshot.connected ? values[index] : null);
        if(history[key].length > SPLIT_DISPLAY_HISTORY_LIMIT) history[key].shift();
      });
      lastSample = snapshot.receivedAt;
    }
    draw();
  }
  function disconnected(){
    if(peer) offers.delete(peer);
    live = false;peer = null;expectedHost=null;disconnectedAt=Date.now();
    wait.classList.remove("hidden");
    write("splitDisplayWaitTitle", "메인 화면 연결을 기다리고 있습니다");
    write("splitDisplayWaitCopy", "이 화면을 열어두면 메인 화면과 자동으로 다시 연결됩니다.");
    write("splitDisplayWaitStatus", "메인 화면을 자동으로 찾는 중입니다.");
    write("splitDisplayConnection", "메인 화면 연결 끊김");
  }
  function connect(nextSession,host){
    if(disposed) return;
    if(link && nextSession===session){
      if(live && peer===host && Date.now()-lastSeen<=3000) return;
      expectedHost=host || null;peer=null;live=false;
      link.send("ready");return;
    }
    if(link){link.send("closed");link.close();}
    if(nextSession!==session){
      Object.values(history).forEach(values=>{values.length=0;});
      linkQuality.samples.length=0;linkQuality.current={};lastSample=0;activeStage=0;
    }
    session=nextSession;expectedHost=host || null;peer=null;live=false;
    try{
      const url=new URL(window.location.href);url.hash="session="+session;
      window.history.replaceState(null,"",url.href);
    }catch(_error){}
    link = window.Flash7.createSplitLink(session, "display", (type, payload, sender)=>{
      if(peer && sender !== peer) return;
      if(expectedHost && sender!==expectedHost) return;
      if(type === "welcome"){
        peer = sender;live = true;lastSeen = Date.now();
        wait.classList.add("hidden");
        apply(payload);
      }else if(type === "snapshot" && live){
        lastSeen = Date.now();apply(payload);
      }else if(type === "closed") disconnected();
    });
    if(window.opener) link.attachWindow(window.opener);
    link.send("ready");
  }
  function findHost(){
    const now=Date.now();
    offers.forEach((offer,key)=>{if(now-offer.seenAt>4000) offers.delete(key);});
    const offer=chooseSplitDisplayOffer(Array.from(offers.values()),session,peer);
    if(!offer || (offer.session!==session && (live || now-disconnectedAt<2500))) return;
    if(!live || peer!==offer.instance || now-lastSeen>3000) connect(offer.session,offer.instance);
  }
  function dispose(){
    if(disposed) return;
    disposed = true;
    clearInterval(heartbeat);
    discovery?.close();
    releaseChartControls();
    attitudeView.dispose();
    qualityRoot.removeEventListener("click",chooseLinkMetric);
    if(link){ link.send("closed");link.close(); }
    window.removeEventListener("resize",redraw);
    window.removeEventListener("pagehide",suspend);
    window.removeEventListener("pageshow",restored);
  }
  function suspend(event){
    if(document.body.classList.contains("online-mission-viewer")){if(!event.persisted)dispose();return;}
    if(!event.persisted){dispose();return;}
    clearInterval(heartbeat);heartbeat=null;
    discovery?.close();discovery=null;
    if(link){link.send("closed");link.close();link=null;}
    offers.clear();disconnected();
  }
  function restored(event){if(event.persisted&&!document.body.classList.contains("online-mission-viewer")) resume();}
  window.addEventListener("resize",redraw);
  window.addEventListener("pagehide",suspend);
  window.addEventListener("pageshow",restored);
  function resume(){
    if(disposed || heartbeat) return;
    try{
      discovery=window.Flash7.createSplitDiscovery("display",(session,instance)=>{
        offers.set(instance,{session,instance,seenAt:Date.now()});findHost();
      });
      if(session) connect(session);
      discovery.find(session);
      heartbeat=setInterval(()=>{
        if(live && Date.now()-lastSeen>15000) disconnected();
        findHost();
        link?.send(live ? "alive" : "ready");
        if(!live) discovery.find(session);
      },1000);
    }catch(_error){
      write("splitDisplayWaitTitle", "화면 연결을 시작하지 못했습니다");
      write("splitDisplayWaitCopy", "같은 브라우저의 메인 화면에서 보조 화면 열기를 눌러주세요.");
    }
  }
  // The online viewer feeds this screen from the relay instead of the session link.
  function clearHistory(){
    Object.values(history).forEach(values=>{ values.length = 0; });
    activeStage = 0;lastSample = 0;
  }
  function clearDisplay(){
    clearHistory();
    linkQuality.samples = [];linkQuality.current = {};
    updateRecovery(null, linkQuality.singleStage);
    applyPyroOutputs(null, false);
    attitudeView.update(null);
    draw();
  }
  function seedHistory(points){
    clearHistory();
    const latest = points.at(-1)?.telemetry;
    for(const {telemetry:sample} of points.filter(point=>point.telemetry?.stageId === latest?.stageId).slice(-SPLIT_DISPLAY_HISTORY_LIMIT)){
      const values = [sample.altitude,sample.speed,sample.gforce,...sample.gyro,sample.receivedAt];
      Object.keys(history).forEach((key,index)=>history[key].push(values[index]));
    }
    activeStage = latest?.stageId || 0;lastSample = latest?.receivedAt || 0;
    draw();
  }
  function markStale(){
    write("splitDisplayConnection", "수신 끊김 · 마지막 수신값");
    write("splitQuickConnectionText", "DISCONNECTED");
    document.getElementById("splitQuickConnection").classList.remove("is-connected");
    applyPyroOutputs(lastPyro, false);
    attitudeView.fade();
  }
  if(document.body.classList.contains("online-mission-viewer")){
    window.Flash7.remoteTelemetry = {apply, clear:clearDisplay, seed:seedHistory, stale:markStale, dispose};
  }else resume();
})();
