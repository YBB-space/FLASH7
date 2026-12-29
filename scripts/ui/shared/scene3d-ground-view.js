/* What the 3D camera puts first: the path, the vehicle, the view from the ground, or a camera on the airframe that
 * looks up or down. Space goes through them; "auto" leaves the choice to scene3d-auto-view.js. The ground view stands
 * beside the launch pad or the estimated landing point, looks up and tracks the vehicle. To or from the ground and the
 * onboard cameras the picture fades out, changes place and fades in again. Presentation only. */
const GYRO_GROUND_VIEW=Object.freeze({eyeM:2,eyeMaxM:40,standM:18,nearM:10,zenith:.12,highZenith:.35,reachM:250,fadeOutSec:.28,fadeInSec:.45,framing:1.5,bareFraming:2.6});
const GYRO_SCENE_FOCUS=Object.freeze({auto:"자동 시점",flight:"궤적 우선",vehicle:"로켓 우선",ground:"지상 시점",up:"로켓에서 위쪽",down:"로켓에서 아래쪽"});
// Onboard camera in meters from the middle of the airframe: beside it, away from the rail, at the far end of what it films.
const GYRO_ONBOARD_VIEW=Object.freeze({side:Object.freeze([-.559,0,.829]),outM:.34,alongM:1.05,aimM:6,fovDeg:74,maxFovDeg:100,nearM:.05,lookDeg:80});
// wanted is ground, up, down or empty for the normal camera, shown the one on screen; they differ while the picture fades out.
const gyroGroundView={wanted:"",shown:"",fading:false,look:[0,0],veil:0,sizeM:0,east:0,north:0,spot:null,side:[0,1],eyeM:2,zoom:1,signature:"",updatedAt:0};

function leaveGyroGroundView(){gyroGroundView.wanted="";}
function getGyroGroundViewSignature(){return [gyroSceneView.mode,gyroSceneView.preset,gyroCameraState.manualZoomUntilMs||0].join("|");}
function getGyroSceneFocus(){return gyroGroundView.wanted || (gyroSceneView.mode==="free"?"":gyroSceneView.mode);}
function setGyroSceneFocus(focus,byAuto=false){
  if(!GYRO_SCENE_FOCUS[focus]) return;
  gyroAutoView.on=byAuto || focus==="auto";
  if(focus==="auto"){
    focus=gyroAutoView.applied=GYRO_AUTO_FOCUS[gyroAutoView.phase];
    if(getGyroSceneFocus()===focus){syncGyroSceneControls();return;}
  }
  const stand=focus==="ground" || focus==="up" || focus==="down";
  startGyroFocusBlend(stand);
  leaveGyroGroundView();
  rebaseGyroSceneOrbit();
  Object.assign(gyroSceneView,{mode:focus==="flight"?"flight":"vehicle",dollyZoom:false,autoFrame:true,userAdjusted:true});
  Object.assign(gyroCameraState,{manualZoomUntilMs:0,panX:0,panY:0,panZ:0});
  if(stand) Object.assign(gyroGroundView,{wanted:focus,signature:getGyroGroundViewSignature()});
  syncGyroSceneControls();requestGyroSceneRender();
}
function cycleGyroSceneFocus(){
  const order=Object.keys(GYRO_SCENE_FOCUS),shown=getGyroSceneFocus(),after=name=>order[(order.indexOf(name)+1)%order.length];
  let next=after(gyroAutoView.on?"auto":shown);
  // Leaving the automatic views must change something on screen.
  if(gyroAutoView.on && next===shown) next=after(next);
  setGyroSceneFocus(next);showGyroSceneNote(GYRO_SCENE_FOCUS[next]);
}
let gyroSceneNoteTimer=0;
function showGyroSceneNote(text){
  const note=document.getElementById("gyroSceneNote");
  if(!note) return;
  note.textContent=text;note.classList.add("is-shown");
  clearTimeout(gyroSceneNoteTimer);gyroSceneNoteTimer=setTimeout(()=>note.classList.remove("is-shown"),1100);
}

// Swing between two cameras around what they look at, instead of cutting or flying through it.
function mixGyroCamera(from,to,amount){
  const mix=(a,b)=>a+(b-a)*amount;
  const polar=({eye,center})=>{const d=vec3Sub(eye,center),r=vec3Length(d);return {r,yaw:Math.atan2(d[0],d[2]),lift:Math.asin(clampLocal(d[1]/Math.max(1e-8,r),-1,1))};};
  const a=polar(from),b=polar(to),turn=Math.atan2(Math.sin(b.yaw-a.yaw),Math.cos(b.yaw-a.yaw));
  const center=to.center.map((value,i)=>mix(from.center[i],value)),yaw=a.yaw+turn*amount,lift=mix(a.lift,b.lift);
  const distance=Math.exp(mix(Math.log(Math.max(1e-6,a.r)),Math.log(Math.max(1e-6,b.r))));
  return {center,eye:[center[0]+Math.sin(yaw)*Math.cos(lift)*distance,center[1]+Math.sin(lift)*distance,center[2]+Math.cos(yaw)*Math.cos(lift)*distance]};
}
// The last camera is kept in meters relative to the vehicle, so a climbing vehicle does not drag the swing along.
// hold keeps the old picture still until the fade has covered it.
function startGyroFocusBlend(hold=false){
  gyroSceneView.focusBlend=gyroSceneView.lastCamera && !gyroGroundView.shown?{from:gyroSceneView.lastCamera,at:Date.now(),hold}:null;
}
function applyGyroFocusBlend(camera,look,units,now=Date.now()){
  const base=[look.x,look.y,look.z],blend=gyroSceneView.focusBlend;
  let result=camera;
  if(blend){
    const waiting=blend.hold && gyroGroundView.wanted && !gyroGroundView.shown,t=waiting?0:(now-blend.at)/900;
    if(t>=1 || t<0 || (blend.hold && !waiting)) gyroSceneView.focusBlend=null;
    else{
      const from={eye:blend.from.eye.map((n,i)=>base[i]+n/units),center:blend.from.center.map((n,i)=>base[i]+n/units)};
      const {eye,center}=mixGyroCamera(from,camera,smoothGyroStep(0,1,t));result={eye,center};
      requestGyroSceneRender();
    }
  }
  gyroSceneView.lastCamera={eye:result.eye.map((n,i)=>(n-base[i])*units),center:result.center.map((n,i)=>(n-base[i])*units)};
  return result;
}

// Where to stand: on the current camera's side so directions stay familiar, but never on the vehicle's way in,
// which would put it straight overhead.
function getGyroGroundViewSide(vehicle,spot,cameraSide){
  const east=spot.east-vehicle.east,north=spot.north-vehicle.north,length=Math.hypot(east,north);
  const along=length>3?[east/length,north/length]:null;
  const size=Math.hypot(...cameraSide)||1,side=cameraSide.map(value=>value/size);
  if(along){
    const back=Math.min(0,side[0]*along[0]+side[1]*along[1]);
    side[0]-=along[0]*back;side[1]-=along[1]*back;
  }
  const rest=Math.hypot(...side);
  return rest>.05?side.map(value=>value/rest):along||[0,1];
}
// Dragging walks around the spot and raises or lowers the eye.
function moveGyroGroundView(dx,dy){
  const view=gyroGroundView,angle=-dx*.26*DEG_TO_RAD,c=Math.cos(angle),s=Math.sin(angle);
  const turn=([east,north])=>[east*c-north*s,north*c+east*s];
  view.side=turn(view.side);
  if(view.spot){
    const [east,north]=turn([view.east-view.spot.east,view.north-view.spot.north]);
    view.east=view.spot.east+east;view.north=view.spot.north+north;
  }
  view.eyeM=clampLocal(view.eyeM*Math.exp(-dy*.008),1,GYRO_GROUND_VIEW.eyeMaxM);
}
function getGyroGroundSpot(vehicle,height){
  const view=gyroGroundView,landing=gyroLandingState,below={east:vehicle.east,north:vehicle.north};
  if(landing.estimate && Number.isFinite(landing.east)){
    const spot={east:landing.east,north:landing.north};
    // The estimate is an absolute GPS place and a live path only a relative one. If they do not meet, stand below the vehicle.
    return Math.hypot(spot.east-vehicle.east,spot.north-vehicle.north)>Math.max(GYRO_GROUND_VIEW.reachM,height*3)?below:spot;
  }
  if(landing.touchdown) return (view.shown==="ground" && view.spot) || below;
  return isGyroVehicleFalling()?below:{east:0,north:0};
}
function syncGyroGroundVeil(level){
  const veil=document.getElementById("gyroSceneVeil"),opacity=smoothGyroStep(0,1,level).toFixed(3);
  if(veil && veil.style.opacity!==opacity) veil.style.opacity=opacity;
}
// Fade out, change the camera while nothing is visible, fade in. Changing one's mind halfway just fades back.
function stepGyroGroundFade(dt,wanted){
  const view=gyroGroundView,rule=GYRO_GROUND_VIEW;
  // The first frame after a pause must not swallow part of the fade.
  if(!view.fading) dt=0;
  view.fading=wanted!==view.shown || view.veil>0;
  if(wanted!==view.shown){
    view.veil=Math.min(1,view.veil+dt/rule.fadeOutSec);
    if(view.veil>=1) Object.assign(view,{shown:wanted,sizeM:0,look:[0,0],zoom:1});
  }else view.veil=Math.max(0,view.veil-dt/rule.fadeInSec);
  syncGyroGroundVeil(view.veil);
  if(view.veil>0) requestGyroSceneRender();
}
// vehicle: east, north and altitude above the launch site in meters. Returns null while the normal camera is used.
function stepGyroGroundView(vehicle,cameraSide,heightAt,allowed,now=Date.now()){
  const view=gyroGroundView,rule=GYRO_GROUND_VIEW,ground=(east,north)=>heightAt?heightAt(east,north):0;
  const dt=clampLocal((now-view.updatedAt)/1000,0,.1),height=vehicle.altM-ground(vehicle.east,vehicle.north),spot=getGyroGroundSpot(vehicle,height);
  view.updatedAt=now;
  if(view.wanted && view.signature!==getGyroGroundViewSignature()){leaveGyroGroundView();syncGyroSceneControls();}
  const wanted=allowed?view.wanted:"";
  if(wanted==="ground" && view.shown!=="ground"){
    view.side=getGyroGroundViewSide(vehicle,spot,cameraSide);
    Object.assign(view,{eyeM:rule.eyeM,east:spot.east+view.side[0]*rule.standM,north:spot.north+view.side[1]*rule.standM});
  }
  stepGyroGroundFade(dt,wanted);
  if(wanted==="ground" || view.shown==="ground"){
    // From far below a slow walk is enough, and a changing estimate does not swing the picture.
    const follow=1-Math.exp(-dt/(1.5+Math.max(0,height)/400));
    view.spot=spot;
    view.east+=(spot.east+view.side[0]*rule.standM-view.east)*follow;view.north+=(spot.north+view.side[1]*rule.standM-view.north)*follow;
    // High up it stands farther out, so the vehicle is seen from the side and not only its tail.
    const zenith=rule.zenith+(rule.highZenith-rule.zenith)*smoothGyroStep(100,800,height);
    const east=view.east-vehicle.east,north=view.north-vehicle.north,apart=Math.hypot(east,north),least=Math.max(rule.nearM,height*zenith);
    if(apart<least){
      const [x,y]=apart>.01?[east/apart,north/apart]:view.side;
      view.east=vehicle.east+x*least;view.north=vehicle.north+y*least;
    }
  }
  if(view.shown==="up" || view.shown==="down") return {onboard:view.shown};
  return view.shown?{east:view.east,north:view.north,heightM:ground(view.east,view.north)+view.eyeM,zoom:view.zoom,dt}:null;
}
// The farther the camera stands, the longer the lens, so the vehicle keeps its size on screen. extent is the height of
// the vehicle, with its canopy if open, in world units.
function getGyroGroundCamera(stand,look,units,extent,open,aspect,near,far){
  const view=gyroGroundView,center=[look.x,look.y,look.z],eye=[-stand.east/units,stand.heightM/units,stand.north/units];
  const away=vec3Sub(eye,center),distance=Math.max(1e-6,vec3Length(away)),widest=GYRO_SCENE_FOV_DEG*DEG_TO_RAD;
  // A bare vehicle seen from below looks shorter. High up it is shown a little smaller, which keeps the feeling of distance.
  const seen=open?GYRO_GROUND_VIEW.framing:GYRO_GROUND_VIEW.bareFraming*clampLocal(Math.hypot(away[0],away[2])/distance,.3,1);
  const sizeM=extent*units*seen*(1+.5*smoothGyroStep(200,3000,distance*units));
  // An opening canopy widens the picture gradually.
  view.sizeM=view.sizeM>0?view.sizeM*Math.pow(sizeM/view.sizeM,1-Math.exp(-stand.dt/.4)):sizeM;
  const fov=Math.min(widest,2*Math.atan(view.sizeM/units*stand.zoom/Math.min(1,Math.max(.25,aspect))/(2*distance)));
  // A long lens needs depth precision at the vehicle, not in front of the eye.
  const front=Math.max(near,distance*.004);
  return {eye,center,fovDeg:fov/DEG_TO_RAD,view:mat4LookAt(eye,center,[0,1,0]),projection:mat4Perspective(fov,aspect,front,far)};
}

// pose: airframe middle in world units and its attitude. times: seconds since each recovery event, or null before the first.
function getGyroOnboardCamera(direction,pose,times,units,aspect,far){
  const view=gyroGroundView,rule=GYRO_ONBOARD_VIEW,add=(point,vector,amount)=>point.map((value,i)=>value+vector[i]*amount);
  // Under a canopy the airframe may point anywhere; up is then the sky with the canopy, down the ground.
  const axis=quatRotateVector(pose.quaternion,[0,1,0]),level=quatMul(quatBetweenGyroVectors(axis,[0,1,0]),pose.quaternion);
  const mount=times?quatSlerpShortest(pose.quaternion,level,smoothGyroStep(.1,1.8,times.deployed)):pose.quaternion;
  // Looking down it sits at the top of what is still in one piece, clear of the cords; on the ground it steps back up.
  let back=rule.alongM;
  if(times && direction==="down"){
    const to=(value,seconds,from,until)=>{if(seconds>=0) back+=(value-back)*smoothGyroStep(from,until,seconds);};
    to(-.1,times.deployed,0,1);to(-.45,times.main,0,1);to(1.9,times.landed,0,1.5);
  }
  const along=quatRotateVector(mount,[0,direction==="up"?1:-1,0]),out=quatRotateVector(mount,rule.side);
  const eye=add(add(pose.center,out,rule.outM/units),along,-back/units);
  let ahead=vec3Normalize(vec3Sub(add(pose.center,along,rule.aimM/units),eye)),up=out;
  // Dragging turns the camera on its mount.
  const turn=(vector,about,degrees)=>quatRotateVector(quatFromAxisAngle(about,degrees*DEG_TO_RAD),vector);
  ahead=turn(ahead,up,view.look[0]);
  const right=vec3Normalize(vec3Cross(ahead,up));
  up=turn(up,right,view.look[1]);ahead=turn(ahead,right,view.look[1]);
  const fov=Math.min(rule.maxFovDeg,2*Math.atan(Math.tan(rule.fovDeg*DEG_TO_RAD/2)*view.zoom)/DEG_TO_RAD);
  return {eye,center:add(eye,ahead,1/units),up,fovDeg:fov,projection:mat4Perspective(fov*DEG_TO_RAD,aspect,rule.nearM/units,far)};
}
// A drag while the camera is not orbiting the vehicle. Returns false when the normal camera should take it.
function dragGyroStandView(dx,dy){
  const focus=getGyroSceneFocus(),view=gyroGroundView,limit=GYRO_ONBOARD_VIEW.lookDeg;
  if(focus==="ground") moveGyroGroundView(dx,dy);
  else if(view.wanted) view.look=[clampLocal(view.look[0]+dx*.14,-limit,limit),clampLocal(view.look[1]+dy*.14,-limit,limit)];
  else return false;
  return true;
}

// Space belongs to the 3D view unless something else on screen needs it: text, dialogs, or a control reached by keyboard.
// A button that was only clicked stays focused; Space must switch the view there, not press the button again. Browsers
// report :focus-visible for it as soon as any key goes down, so the last way of moving the focus is kept here.
let gyroFocusByKeyboard=false;
function trackGyroFocusSource(event){
  if(event.type==="pointerdown") gyroFocusByKeyboard=false;
  else if(event.key==="Tab") gyroFocusByKeyboard=true;
}
function wantsGyroSceneSpace(event){
  if(event.key!==" " || event.ctrlKey || event.metaKey || event.altKey || getGyroPreviewMode()!=="3d") return false;
  const canvas=gyroGl?.canvas,target=event.target instanceof Element?event.target:document.body;
  if(!canvas?.clientWidth || !(document.body.classList.contains("flight-dashboard-view-active") || isGyroViewportExpanded()) || isWelcomeStartVisible()) return false;
  if(target.closest('input:not([type="checkbox"]):not([type="radio"]),textarea,select,[contenteditable="true"]')) return false;
  if([...document.querySelectorAll('[id$="Overlay"]:not(#settingsOverlay,#controlsOverlay),.split-entry')].some(node=>node.getClientRects().length)) return false;
  const control=target.closest('button,a[href],summary,input,[role="button"],[role="switch"]');
  return !control || !gyroFocusByKeyboard;
}
function handleGyroSceneSpace(event){
  if(!wantsGyroSceneSpace(event)) return;
  event.preventDefault();event.stopImmediatePropagation();
  if(event.type==="keydown" && !event.repeat) cycleGyroSceneFocus();
}
