/* Automatic views: follows the flight and picks the view for each part of it. Launch from the ground, the climb as a
 * path, the vehicle around apogee and both ejections, the path in between, the landing from the ground again.
 * It works from the displayed altitude, so live flights, replays and the simulator behave the same. Presentation only. */
const GYRO_AUTO_VIEW=Object.freeze({launchM:3,launchMps:6,climbM:300,leadSec:5,afterEjectionSec:5,mainM:457.2,groundM:150});
const GYRO_AUTO_FOCUS=Object.freeze({pad:"vehicle",boost:"ground",climb:"flight",apogee:"vehicle",drogue:"flight",main:"vehicle",landing:"ground"});
const gyroAutoView={on:true,phase:"pad",applied:"",altM:NaN,vz:0,peakVz:0,at:0};

function resetGyroAutoView(){Object.assign(gyroAutoView,{phase:"pad",applied:"",altM:NaN,vz:0,peakVz:0,at:0});}
// Past apogee, whether or not the views follow it.
function isGyroVehicleFalling(){return ["apogee","drogue","main","landing"].includes(gyroAutoView.phase) && gyroAutoView.vz<0;}

// altM is above the launch site, heightM above the ground below. times: seconds since each ejection, or null.
function getNextGyroFlightPhase(phase,{altM,heightM,vz,peakVz,times}){
  const rule=GYRO_AUTO_VIEW,launched=altM>rule.launchM && vz>rule.launchMps,falling=vz<-1,low=falling && heightM<=rule.groundM;
  // Without thrust the climb ends after about vz/g; drag only shortens it a little.
  const nearApogee=falling || (vz<peakVz-3 && vz/9.81<=rule.leadSec);
  const mainSoon=times?.main>=0 || (falling && altM-rule.mainM<=-vz*rule.leadSec);
  if(phase==="pad" || phase==="landing") return launched?"boost":phase==="pad" && falling && altM>30?"apogee":phase;
  if(phase==="boost" || phase==="climb"){
    // A low flight stays with the view from the ground.
    if(nearApogee && heightM>rule.groundM) return "apogee";
    if(falling) return "landing";
    return altM>=rule.climbM?"climb":phase;
  }
  if(low) return "landing";
  // A dip in a noisy climb is not apogee; go back once it clearly climbs on.
  if(phase==="apogee" && !(times?.deployed>=0) && vz/9.81>rule.leadSec+2) return altM>=rule.climbM?"climb":"boost";
  if(phase==="main" || mainSoon) return "main";
  return phase==="apogee" && times?.deployed>=rule.afterEjectionSec?"drogue":phase;
}
function stepGyroAutoView(altM,heightM,times,now=Date.now()){
  const view=gyroAutoView,dt=(now-view.at)/1000;
  if(!Number.isFinite(altM)) return;
  if(!Number.isFinite(view.altM) || dt<0 || dt>2) Object.assign(view,{altM,vz:0,peakVz:0,at:now});
  else if(dt>=.08){
    view.vz+=((altM-view.altM)/dt-view.vz)*(1-Math.exp(-dt/.35));
    view.peakVz=view.phase==="pad" || view.phase==="landing"?Math.max(0,view.vz):Math.max(view.peakVz,view.vz);
    Object.assign(view,{altM,at:now});
    view.phase=getNextGyroFlightPhase(view.phase,{altM,heightM,vz:view.vz,peakVz:view.peakVz,times});
  }
  const focus=GYRO_AUTO_FOCUS[view.phase];
  if(!view.on || focus===view.applied) return;
  view.applied=focus;
  if(getGyroSceneFocus()!==focus) setGyroSceneFocus(focus,true);
}
