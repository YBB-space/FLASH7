/* Frontend demonstration only. No board protocol or actuator commands. Altitudes are AGL.
 * Figures of the team's PDR2. With the brake shut the ascent gives p.42: 4.26 s burn, 98.4 m/s2, 28.5 m/s at the end of
 * the rail, 308 m/s, 3,236 m. The fully open brake keeps the ratio of p.124. Canopies p.132-133.
 * The Main opens where both RRC3+ fire it, at 1,500 ft (team decision of 2026-12-30, p.91).
 * The PDR leaves the start of BRAKING and the end of both ejection states open; those two times are
 * assumptions, and so is the second for which an ejection output stays on (as the ignition output of the firmware). */
const ARAEA_FLIGHT_SIM = Object.freeze({
  targetAltitudeM:3048, targetAltitudeFt:10000, burnSec:4.26,
  gravity:9.80665, motorAcceleration:108.3, motorDecline:0.287,
  bodyDrag:0.000293, brakeDrag:0.000295, atmosphereHeightM:8500,
  deploymentRate:1.1, controlIntervalSec:0.12, brakeDelaySec:1,
  drogueDelayMs:1000, drogueFallMps:24.8, mainAltitudeM:457.2, mainFallMps:6.1,
  ejectionStateMs:2000, ejectionOutputMs:1000, pathForwardMps:20
});

function createAraeaFlightController(){
  return {deployment:0, target:0, nextControlSec:0, mode:"STOWED"};
}

// Flight state of the PDR (p.93), as a step of the mission sequence.
function getAraeaSimulationStep(state, now){
  if(state.flightStartMs==null) return state.st===1 ? "count" : "standby";
  if(state.landed) return "landed";
  const opening = since=>now-since < ARAEA_FLIGHT_SIM.ejectionStateMs;
  if(state.mainDeployed) return opening(state.mainDeployedMs) ? "main-ejection" : "main-descent";
  if(state.drogueDeployed) return opening(state.drogueDeployedMs) ? "drogue-ejection" : "drogue-descent";
  if(state.apogeeMs) return "apogee";
  if(state.araeaFlight?.mode==="APOGEE_CONTROL") return "braking";
  return now-state.flightStartMs < ARAEA_FLIGHT_SIM.burnSec*1000 ? "powered" : "coasting";
}
// Ejection outputs that are on now, as the bit mask that a board reports.
function getAraeaSimulationOutputs(state, now){
  const bit = (channel, deployed, since)=>deployed && now-since < ARAEA_FLIGHT_SIM.ejectionOutputMs ? 1 << (channel-1) : 0;
  return bit(ARAEA_PYRO.drogue, state.drogueDeployed, state.drogueDeployedMs) | bit(ARAEA_PYRO.main, state.mainDeployed, state.mainDeployedMs);
}
// Name of that state on the status bar and the second screen. The first ones keep the names every mission uses.
function getAraeaStepLabel(step){
  return {standby:"PRE FLIGHT", count:"COUNTDOWN", powered:"POWERED FLIGHT"}[step] || step.replace(/-/g," ").toUpperCase();
}

function constrainAraeaLaunchRail(state,stepMs,dt,previousAltitude,previousVelocity){
  if(state.railExitMs!=null||state.landed||state.apogeeMs)return;
  const travel=getGyroLaunchRailTravelM();
  if(getGyroLaunchRailState(state.altM).phase==='FREE'&&state.velU>0){
    const fraction=Math.max(0,Math.min(1,(travel-previousAltitude)/Math.max(1e-9,state.altM-previousAltitude)));
    state.railExitMs=stepMs-(1-fraction)*dt*1000;
    state.railExitSpeedMps=previousVelocity+(state.velU-previousVelocity)*fraction;
    const released=1-fraction;state.posE*=released;state.posN*=released;state.velE*=released;state.velN*=released;
    return;
  }
  state.posE=state.posN=state.velE=state.velN=state.accE=state.accN=0;
  state.pitchDeg=GYRO_LAUNCH_RAIL.pitchDeg;state.yawDeg=GYRO_LAUNCH_RAIL.headingDeg;state.rollDeg=0;
}

// The fins keep the nose on the flight path: nearly upright while fast, lying at apogee, nose-down after it.
// The PDR gives no horizontal speed, so 20 m/s is an assumption. It turns the vehicle only; the simulated ground
// track stays as it is.
function getAraeaFlightPathAngleDeg(verticalSpeedMps){
  return Math.atan2(verticalSpeedMps, ARAEA_FLIGHT_SIM.pathForwardMps) * 180 / Math.PI;
}

function araeaDragAcceleration(altitude, velocity, deployment){
  const density = Math.exp(-Math.max(0, altitude) / ARAEA_FLIGHT_SIM.atmosphereHeightM);
  const drag = ARAEA_FLIGHT_SIM.bodyDrag + ARAEA_FLIGHT_SIM.brakeDrag * deployment * deployment;
  return density * drag * velocity * Math.abs(velocity);
}

function predictAraeaApogee(altitude, velocity, deployment){
  let h = Math.max(0, altitude), v = Math.max(0, velocity);
  // Midpoint integration includes the change in atmospheric density during coast.
  for(let i=0;i<1200 && v>0;i++){
    const dt = Math.min(0.15, v / ARAEA_FLIGHT_SIM.gravity);
    const a = -ARAEA_FLIGHT_SIM.gravity - araeaDragAcceleration(h,v,deployment);
    const midV = Math.max(0,v+a*dt*.5), midH = h+v*dt*.5;
    h += midV*dt;
    v += (-ARAEA_FLIGHT_SIM.gravity - araeaDragAcceleration(midH,midV,deployment))*dt;
  }
  return h;
}

function stepAraeaFlightController(control, altitude, velocity, elapsedSec, dt, recovering){
  const boost = elapsedSec < ARAEA_FLIGHT_SIM.burnSec;
  const coasting = !boost && velocity > 0 && !recovering;
  if(!coasting || elapsedSec < ARAEA_FLIGHT_SIM.burnSec+ARAEA_FLIGHT_SIM.brakeDelaySec){
    control.target = 0;
    control.mode = boost ? "BOOST" : coasting ? "COASTING" : "RECOVERY";
  }else if(elapsedSec >= control.nextControlSec){
    control.nextControlSec = elapsedSec + ARAEA_FLIGHT_SIM.controlIntervalSec;
    let low = 0, high = 1;
    if(predictAraeaApogee(altitude,velocity,0) <= ARAEA_FLIGHT_SIM.targetAltitudeM){
      high = 0;
    }else{
      for(let i=0;i<11;i++){
        const middle = (low+high)*.5;
        if(predictAraeaApogee(altitude,velocity,middle)>ARAEA_FLIGHT_SIM.targetAltitudeM) low=middle;
        else high=middle;
      }
    }
    control.target = high;
    control.mode = "APOGEE_CONTROL";
  }
  const change = Math.max(-ARAEA_FLIGHT_SIM.deploymentRate*dt,
    Math.min(ARAEA_FLIGHT_SIM.deploymentRate*dt,control.target-control.deployment));
  control.deployment = Math.max(0,Math.min(1,control.deployment+change));
  // Thrust averaged over the step that ends now, so that the flight does not depend on the step length.
  const from = elapsedSec-dt, burning = Math.max(0,Math.min(1,(ARAEA_FLIGHT_SIM.burnSec-from)/dt));
  const u = Math.max(0,(from+burning*dt*.5)/ARAEA_FLIGHT_SIM.burnSec);
  const motor = burning*ARAEA_FLIGHT_SIM.motorAcceleration*(1-ARAEA_FLIGHT_SIM.motorDecline*u);
  return motor-ARAEA_FLIGHT_SIM.gravity-araeaDragAcceleration(altitude,velocity,control.deployment);
}

function isAraeaFlightSimulation(){
  const profile = simState && (simState.st===1 || simState.flightStartMs!=null) && simState.flightProfile
    ? simState.flightProfile : uiSettings && uiSettings.selectedMission;
  return !!simEnabled && !isReplayDataSourceActive && !isReplayScreenActive && !devParachuteDrop &&
    getDisplayOperationModeValue()==="flight" && normalizeSelectedMission(profile)==="araea_i";
}

function isAraeaSimulationRunning(){
  return isAraeaFlightSimulation() && (simState.st===1 || simState.flightStartMs!=null);
}

function syncAraeaSimulationAction(){
  const button=document.getElementById("araeaSimLaunchBtn");
  if(!button) return;
  button.hidden=!(simEnabled && !isReplayDataSourceActive && !isReplayScreenActive &&
    getDisplayOperationModeValue()==="flight" && normalizeSelectedMission(uiSettings && uiSettings.selectedMission)==="araea_i");
  button.disabled=isAraeaSimulationRunning() && !simState.landed;
}

function startAraeaFlightSimulation(){
  if(!simEnabled || isReplayDataSourceActive || isReplayScreenActive || getDisplayOperationModeValue()!=="flight" ||
     normalizeSelectedMission(uiSettings && uiSettings.selectedMission)!=="araea_i" ||
     (isAraeaSimulationRunning() && !simState.landed)) return false;
  stopCountdownAudio();
  if(virtualMissionActive) stopVirtualMission("user");
  resetReplayMissionRuntime();
  handleSimCommand({http:"/countdown_start"});
  simState.countdownTotalMs=10000;simState.cdMs=10000;
  clearSequenceWaiting();
  onIncomingSample(buildSimSample(),"SIMULATION",{forceUi:true});
  setControlCenterOpen(false);
  showToast("ARAEA-I 비행 시뮬레이션을 시작했습니다\n목표 고도는 10,000ft(약 3km)입니다.", "info", {key:"araea-flight-simulation"});
  return true;
}

function stopAraeaFlightSimulation(){
  if(!isAraeaSimulationRunning()) return false;
  stopCountdownAudio();handleSimCommand({http:"/abort"});
  onIncomingSample(buildSimSample(),"SIMULATION",{forceUi:true});
  return true;
}
