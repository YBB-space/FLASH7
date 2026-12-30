/* Shared 3D presentation controls. Camera choices never change telemetry or trajectory units. */
const gyroSceneView = {
  mode:"vehicle", preset:"orbit", grid:true, autoFrame:true, userAdjusted:false,
  anchor:{x:0, y:0, z:0}, frame:0, animateUntil:0,
  dollyZoom:false, orbitReferenceDistance:1.95, flightFrameDistance:0, lensFovDeg:0, lastCamera:null, focusBlend:null, drawnFrame:-1, metersPerUnit:GYRO_TRAIL_BASE_METERS_PER_UNIT
};
const GYRO_SCENE_FOV_DEG = 56;
const GYRO_SCENE_ZOOM_MAX = 120;
const GYRO_SCENE_PITCH = Object.freeze({min:-84, max:88});
const GYRO_SCENE_FRAME_MAX = 500;
const GYRO_SCENE_CAMERA_FLOOR = 0.08;

function getWelcomeVehicleStudioFrame(aspect,center,height,width){
  const fov=40*DEG_TO_RAD;
  const distance=Math.max(height,width/aspect)/(2*Math.tan(fov/2)*.88);
  const yaw=(GYRO_CAMERA_DEFAULT.yawDeg-18)*DEG_TO_RAD,elevation=12*DEG_TO_RAD;
  const eye=[center[0]+Math.sin(yaw)*Math.cos(elevation)*distance,
    center[1]+Math.sin(elevation)*distance,center[2]+Math.cos(yaw)*Math.cos(elevation)*distance];
  return {eye,center,view:mat4LookAt(eye,center,[0,1,0]),projection:mat4Perspective(fov,aspect,.025,2500)};
}

function smoothGyroStep(low,high,value){
  const t=clampLocal((value-low)/(high-low),0,1);
  return t*t*(3-2*t);
}

// Home studio light in clip space: from is the home panel, to is the canvas showing it.
// Two triangles per segment between neighbouring rings; add(stop,index) places one corner.
function addGyroRingTriangles(stops,segments,add){
  for(let ring=0;ring<stops.length-1;ring++)for(let i=0;i<segments;i++){
    const a=stops[ring],b=stops[ring+1];
    add(a,i);add(b,i);add(b,i+1);add(a,i);add(b,i+1);add(a,i+1);
  }
}

function buildWelcomeBackdropGeometry(from,to,opacity){
  const sx=from.width/to.width,sy=from.height/to.height;
  const cx=2*(from.left+from.width/2-to.left)/to.width-1,cy=1-2*(from.top+from.height/2-to.top)/to.height;
  const stops=[[0,.27,.295,.322],[.36,.172,.193,.216],[.65,.078,.09,.102],[1,0,0,0],[60,0,0,0]];
  const pos=[],col=[],segments=48;
  const add=(stop,index)=>{
    const angle=index/segments*Math.PI*2;
    pos.push(cx+Math.cos(angle)*stop[0]*sx,cy+Math.sin(angle)*stop[0]*sy,0);col.push(stop[1],stop[2],stop[3],opacity);
  };
  addGyroRingTriangles(stops,segments,add);
  return {pos,col,count:pos.length/3};
}

// Metric floor below the home vehicle. During entry the same lines settle into the launch-site grid
// (color, width, reach), so nothing dissolves or jumps. gridOpacity is 0 when the scene has no site grid.
function buildWelcomeFloorGeometry(source,viewProj,projection,viewportHeight,eye,units,opacity,settle=0,gridOpacity=0){
  const pos=[],col=[],radius=4.4,mix=(a,b)=>a+(b-a)*settle,site=GYRO_SITE_GRID,sourceViewProj=mat4Mul(source.projection,source.view);
  const pixelAngle=2/(viewportHeight*Math.abs(projection[5]));
  // Same rule as the grid shader: a line family fades where its spacing gets too dense on screen.
  const siteStrength=(n,x,z)=>{
    const dx=x/units-eye[0],dz=z/units-eye[2],flat=Math.max(1e-6,Math.hypot(dx,dz)),range=Math.hypot(flat,eye[1]);
    const across=pixelAngle*range*units,along=across*range/Math.max(1e-6,Math.abs(eye[1])),rx=Math.abs(dx/flat),rz=Math.abs(dz/flat);
    const footprint=Math.max(across*rz+along*rx,across*rx+along*rz),visible=spacing=>1-smoothGyroStep(.03125,.0625,footprint/spacing);
    return Math.min(site.max,site.minor*visible(1)+(n%5?0:site.major*visible(5))+(n%25?0:site.axis*visible(25)));
  };
  const visibility=(n,x,z)=>{
    const away=Math.hypot(x,z);let home=0;
    if(settle<1 && away<radius){
      const clip=mat4TransformVec4(sourceViewProj,x/units,0,z/units,1),edge=clip[3]>1e-5?Math.max(Math.abs(clip[0]),Math.abs(clip[1]))/clip[3]:Infinity;
      home=.2*(1-smoothGyroStep(.2,1,away/radius))*(1-smoothGyroStep(.66,.98,edge));
    }
    const grid=settle>0 && gridOpacity>0 && away<site.fadeToM?siteStrength(n,x,z)*gridOpacity*(1-smoothGyroStep(site.fadeFromM,site.fadeToM,away)):0;
    return mix(home,grid)*opacity;
  };
  // Deliberately quiet: the floor only gives depth and must not compete with the vehicle.
  const line=[.52,.58,.64].map((value,i)=>mix(value,site.color[i])),pixels=mix(1,2);
  const vertex=(point,alpha)=>{pos.push(point[0],point[1],point[2]);col.push(line[0],line[1],line[2],alpha);};
  const side=(point,direction)=>{
    const toEye=vec3Sub(eye,point),normal=vec3Normalize(vec3Cross(direction,toEye));
    const half=pixels*Math.max(1e-6,mat4TransformVec4(viewProj,...point,1)[3])/(viewportHeight*Math.abs(projection[5]));
    return [point.map((n,i)=>n+normal[i]*half),point.map((n,i)=>n-normal[i]*half)];
  };
  // Short pieces near the vehicle, longer ones where the fade is slow.
  const reach=settle>0 && gridOpacity>0?Math.ceil(site.fadeToM):Math.ceil(radius),stops=[];
  for(let at=-reach;at<=reach;at+=at>=-5 && at<5?.25:1) stops.push(at);
  for(let n=-reach;n<=reach;n++)for(const alongZ of [true,false]){
    const direction=alongZ?[0,0,1]:[1,0,0];let previous=null;
    for(const at of stops){
      const x=alongZ?n:at,z=alongZ?at:n,node={point:[x/units,0,z/units],alpha:visibility(n,x,z),sides:null};
      if(previous && (previous.alpha>=.002 || node.alpha>=.002)){
        const [a0,a1]=previous.sides||=side(previous.point,direction),[b0,b1]=node.sides=side(node.point,direction),aa=previous.alpha,ba=node.alpha;
        vertex(a0,aa);vertex(a1,aa);vertex(b0,ba);vertex(b0,ba);vertex(a1,aa);vertex(b1,ba);
      }
      previous=node;
    }
  }
  return {pos,col,count:pos.length/3};
}

function drawWelcomeStudio(source,viewProj,eye,from,to,units,opacity,gridOpacity=0){
  if(opacity<=0 || !from.width || !from.height || !to.width || !to.height)return;
  const gl=gyroGl.gl,line=gyroGl.line;
  const draw=(mesh,mvp)=>{
    gl.bindBuffer(gl.ARRAY_BUFFER,line.trailPosBuf);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(mesh.pos),gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER,line.trailColBuf);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(mesh.col),gl.DYNAMIC_DRAW);
    drawLineBatch(line.trailPosBuf,line.trailColBuf,gl.TRIANGLES,mesh.count,mvp);
  };
  gl.disable(gl.DEPTH_TEST);
  draw(buildWelcomeBackdropGeometry(from,to,opacity),mat4Identity());
  draw(buildWelcomeFloorGeometry(source,viewProj,gyroGl.proj,Math.max(1,to.height),eye,units,1,1-opacity,gridOpacity),viewProj);
  gl.enable(gl.DEPTH_TEST);
}

function getWelcomeVehicleEntryCamera(source,eye,center,projection,from,to,progress){
  if(progress>=1 || !from.width || !from.height || !to.width || !to.height){
    return {eye,center,view:mat4LookAt(eye,center,[0,1,0]),projection};
  }
  const startOffset=vec3Sub(source.eye,source.center),targetOffset=vec3Sub(eye,center);
  const startDistance=vec3Length(startOffset),targetDistance=vec3Length(targetOffset);
  const startYaw=Math.atan2(startOffset[0],startOffset[2]),targetYaw=Math.atan2(targetOffset[0],targetOffset[2]);
  const startElevation=Math.asin(clampLocal(startOffset[1]/Math.max(1e-8,startDistance),-1,1));
  const targetElevation=Math.asin(clampLocal(targetOffset[1]/Math.max(1e-8,targetDistance),-1,1));
  const yawDelta=Math.atan2(Math.sin(targetYaw-startYaw),Math.cos(targetYaw-startYaw));
  const t=progress*progress*(3-2*progress);
  const yaw=startYaw+yawDelta*t,elevation=startElevation+(targetElevation-startElevation)*t;
  const distance=startDistance+(targetDistance-startDistance)*t;
  const nextCenter=source.center.map((value,i)=>value+(center[i]-value)*t);
  const nextEye=[nextCenter[0]+Math.sin(yaw)*Math.cos(elevation)*distance,
    nextCenter[1]+Math.sin(elevation)*distance,nextCenter[2]+Math.cos(yaw)*Math.cos(elevation)*distance];

  // Open the camera framing from the home panel into the full viewport.
  // The model and rail keep exactly the same world-space transforms.
  const sx=from.width/to.width,sy=from.height/to.height;
  const cx=2*(from.left+from.width/2-to.left)/to.width-1;
  const cy=1-2*(from.top+from.height/2-to.top)/to.height;
  const homeProjection=mat4Mul([sx,0,0,0, 0,sy,0,0, 0,0,1,0, cx,cy,0,1],source.projection);
  if(projection[11]===-1){
    homeProjection[10]=projection[10];
    homeProjection[14]=projection[14];
  }
  const nextProjection=homeProjection.map((value,i)=>value+(projection[i]-value)*t);
  return {eye:nextEye,center:nextCenter,view:mat4LookAt(nextEye,nextCenter,[0,1,0]),projection:nextProjection};
}

// Looking down, a vehicle-sized frame would leave only a few meters of ground. Step back with the angle:
// far enough on the ground to see the surroundings, slightly in flight where altitude already does it.
function getGyroSteepViewFactor(pitchDeg,altitudeM){
  const steep=smoothGyroStep(35,80,Math.abs(pitchDeg)),low=1-smoothGyroStep(20,400,Math.max(0,altitudeM));
  return 1+steep*(.5+6.5*low);
}
// Parallel projection only protects the view into the pad structure. In flight it would magnify the ground.
function getGyroSceneProjection(distance,aspect,near,far,overheadLaunchPad=false){
  if(!overheadLaunchPad)return {matrix:mat4Perspective(GYRO_SCENE_FOV_DEG*DEG_TO_RAD,aspect,near,far),mode:"perspective",span:0};
  const span=2*Math.max(1e-8,distance)*Math.tan(GYRO_SCENE_FOV_DEG*DEG_TO_RAD*.5),width=span*Math.max(.01,aspect);
  return {matrix:[2/width,0,0,0, 0,2/span,0,0, 0,0,-2/(far-near),0, 0,0,-(far+near)/(far-near),1],mode:"orthographic",span};
}
function getGyroSceneEyeDistance(distance,projectionMode,metersPerUnit){
  // Orthographic zoom changes the view span, not proximity to the structure.
  return projectionMode==="orthographic"?Math.max(distance,12/getGyroSceneMetersPerUnit(metersPerUnit)):distance;
}

function getGyroSceneMetersPerUnit(value){
  const units=Number(value);return Number.isFinite(units)?Math.max(GYRO_TRAIL_BASE_METERS_PER_UNIT,units):GYRO_TRAIL_BASE_METERS_PER_UNIT;
}
function getGyroSceneUnitRatio(){return GYRO_TRAIL_BASE_METERS_PER_UNIT/getGyroSceneMetersPerUnit(gyroSceneView.metersPerUnit);}
function getGyroSceneCameraFloor(){return GYRO_SCENE_CAMERA_FLOOR*getGyroSceneUnitRatio();}
function rebaseGyroSceneUnits(nextUnits){
  const next=getGyroSceneMetersPerUnit(nextUnits),previous=getGyroSceneMetersPerUnit(gyroSceneView.metersPerUnit);
  if(next===previous)return false;
  const ratio=previous/next;
  for(const key of ['distance','desiredDistance','targetX','targetY','targetZ','panX','panY','panZ'])if(Number.isFinite(gyroCameraState[key]))gyroCameraState[key]*=ratio;
  for(const key of ['x','y','z'])gyroSceneView.anchor[key]*=ratio;
  gyroSceneView.orbitReferenceDistance*=ratio;gyroSceneView.flightFrameDistance*=ratio;gyroSceneView.metersPerUnit=next;return true;
}
function getGyroSceneRocketScale(metersPerUnit){
  const scale=getGyroSceneMetersPerUnit(metersPerUnit);
  // The vehicle and path use the same meters-per-world-unit at every flight scale.
  return getGyroRocketActualHeightM()/(GYRO_ROCKET_TARGET_LENGTH*scale);
}

function getGyroSceneStrokeHalfWidth(point,view,viewportHeight,pixels,orthographicSpan=0){
  if(orthographicSpan>0)return pixels*orthographicSpan/(2*Math.max(1,viewportHeight));
  const depth=Math.max(1e-8,-(view[2]*point.x+view[6]*point.y+view[10]*point.z+view[14]));
  return Math.max(1e-10,depth*Math.tan((gyroSceneView.lensFovDeg||GYRO_SCENE_FOV_DEG)*DEG_TO_RAD*.5)*pixels/Math.max(1,viewportHeight));
}
function getGyroSceneLaunchOffset(metersPerUnit){
  const units=getGyroSceneMetersPerUnit(metersPerUnit);
  return (getGyroRocketActualHeightM()*.5+.05)/units;
}
function getGyroSceneVehicleLift(scale,altitude,metersPerUnit=GYRO_TRAIL_BASE_METERS_PER_UNIT){
  return Math.max(0,scale*GYRO_ROCKET_TARGET_LENGTH*.5+.05/getGyroSceneMetersPerUnit(metersPerUnit)-(Number(altitude)||0));
}

function getGyroSceneZoomLimit(mode, frameDistance){
  return mode === "flight"
    ? Math.min(GYRO_SCENE_FRAME_MAX, Math.max(GYRO_SCENE_ZOOM_MAX*getGyroSceneUnitRatio(), (Number(frameDistance) || 0) * 1.15))
    : GYRO_SCENE_ZOOM_MAX*getGyroSceneUnitRatio();
}

// Looking up from below, the ground stops the camera: it moves closer along the same line instead of leaving the angle.
function groundGyroSceneEye(eye,center,floorY,minDistance){
  if(eye[1]>=floorY) return eye;
  const offset=vec3Sub(eye,center),distance=vec3Length(offset),room=center[1]-floorY;
  const scale=clampLocal(room>0 && offset[1]<0?room/-offset[1]:0,Math.min(1,minDistance/Math.max(1e-8,distance)),1);
  return [center[0]+offset[0]*scale,Math.max(floorY,center[1]+offset[1]*scale),center[2]+offset[2]*scale];
}

function constrainGyroScenePan(){
  if(getGyroPreviewMode() !== "3d" || gyroSceneView.mode !== "free") return;
  gyroCameraState.panY = Math.max(gyroCameraState.panY, getGyroSceneCameraFloor() - gyroSceneView.anchor.y);
}

function getGyroSceneOrbitPitch(pitch, distance, referenceDistance){
  const angle = clampLocal(Number(pitch) || 0, GYRO_SCENE_PITCH.min, GYRO_SCENE_PITCH.max);
  // From below, zooming only changes the distance.
  if(angle < 0) return angle;
  const blend = clampLocal((Math.abs(angle) - 65) / 19, 0, 1);
  const weight = 1 - blend * blend * (3 - 2 * blend);
  const ratio = Math.max(1e-8, Number(referenceDistance) || 1) / Math.max(1e-8, Number(distance) || 1);
  return clampLocal(Math.atan(Math.tan(angle * DEG_TO_RAD) * Math.pow(ratio, 0.42 * weight)) / DEG_TO_RAD, 0, GYRO_SCENE_PITCH.max);
}

function rebaseGyroSceneOrbit(){
  if(gyroSceneView.dollyZoom){
    gyroCameraState.pitchDeg = getGyroSceneOrbitPitch(
      gyroCameraState.pitchDeg, gyroCameraState.distance, gyroSceneView.orbitReferenceDistance
    );
  }
  gyroSceneView.orbitReferenceDistance = Math.max(1e-8, gyroCameraState.distance || gyroCameraState.desiredDistance || 1);
}

function getGyroScenePixelRatio(width, height, deviceRatio, mobile){
  const budget = mobile ? 1500000 : 3000000;
  const pixelLimit = Math.sqrt(budget / Math.max(1, width * height));
  return Math.max(1, Math.min(Number(deviceRatio) || 1, mobile ? 2 : 2.5, pixelLimit));
}

function getGyroSceneFlightFrame(primary, secondary, rocketLength, aspect){
  const boxes = [primary, secondary].filter(Boolean).map(path=>path.bounds || {
    minX:path.current.x, maxX:path.current.x,
    minY:path.current.y, maxY:path.current.y,
    minZ:path.current.z, maxZ:path.current.z
  });
  const low = axis=>Math.min(...boxes.map(box=>box["min" + axis]));
  const high = axis=>Math.max(...boxes.map(box=>box["max" + axis]));
  const radius = Math.hypot(high("X") - low("X"), high("Y") - low("Y"), high("Z") - low("Z")) * 0.5 + rocketLength * 0.65;
  const distance = radius * 1.2 / (Math.sin(GYRO_SCENE_FOV_DEG * DEG_TO_RAD * 0.5) * Math.min(1, Math.max(0.25, aspect)));
  return {
    target:{x:(low("X") + high("X")) * 0.5, y:(low("Y") + high("Y")) * 0.5, z:(low("Z") + high("Z")) * 0.5},
    distance:clampLocal(distance, getGyroCameraMinDistance(), GYRO_SCENE_FRAME_MAX)
  };
}

function syncGyroSceneControls(){
  const view = el.gyro3dViewport;
  if(!view) return;
  const controls = document.querySelector(".scene3d-controls");
  if(!controls) return;
  controls.querySelector('[data-gyro-action="grid"]')?.setAttribute("title","1 m 보조 격자 · 5 m 기준 격자");
  controls.querySelectorAll("[data-gyro-preset]").forEach(button=>{
    button.setAttribute("aria-pressed", String(button.dataset.gyroPreset === gyroSceneView.preset));
  });
  controls.querySelectorAll("[data-gyro-focus]").forEach(button=>{
    button.setAttribute("aria-pressed", String(button.dataset.gyroFocus === (gyroAutoView.on ? "auto" : getGyroSceneFocus())));
  });
  controls.querySelectorAll("[data-gyro-action]").forEach(button=>{
    const action = button.dataset.gyroAction;
    if(action === "zoom-in" || action === "zoom-out"){
      const atLimit = action === "zoom-in"
        ? gyroCameraState.desiredDistance <= getGyroCameraMinDistance() + 0.001
        : gyroCameraState.desiredDistance >= getGyroCameraMaxDistance() - 0.001;
      button.disabled = atLimit;
      button.title = action === "zoom-in" ? (atLimit ? "최대 확대" : "확대") : (atLimit ? "최대 축소" : "축소");
    }
    if(action === "follow") button.setAttribute("aria-pressed", String(gyroSceneView.mode === "vehicle"));
    if(action === "grid") button.setAttribute("aria-pressed", String(gyroSceneView.grid));
    if(action === "expand"){
      button.setAttribute("aria-expanded", String(isGyroViewportExpanded()));
      button.setAttribute("aria-label", isGyroViewportExpanded() ? "3D 확대 화면 닫기" : "3D 화면 크게 보기");
      const label = button.querySelector("span");
      if(label) label.textContent = isGyroViewportExpanded() ? "화면 닫기" : "화면 확대";
    }
  });
  const label = controls.querySelector("[data-gyro-mode-label]");
  if(label) label.textContent = (gyroAutoView.on ? "자동 · " : "") + (gyroGroundView.wanted === "ground" ? "지상에서 추적" : gyroGroundView.wanted ? GYRO_SCENE_FOCUS[gyroGroundView.wanted] : gyroSceneView.mode === "vehicle" ? "기체 추적" : gyroSceneView.mode === "flight" ? "전체 경로" : "시점 고정");
  view.dataset.cameraMode = gyroSceneView.mode;
  controls.dataset.cameraMode = gyroSceneView.mode;
}

// Telemetry and the camera each have a loop; one picture per display frame is enough for both.
function claimGyroSceneFrame(time){
  if(time !== undefined && time === gyroSceneView.drawnFrame) return false;
  gyroSceneView.drawnFrame = time;
  return true;
}

function requestGyroSceneRender(){
  gyroSceneView.animateUntil = Date.now() + 600;
  if(gyroSceneView.frame || !gyroGl) return;
  const draw = time=>{
    gyroSceneView.frame = 0;
    if(document.hidden || !gyroGl) return;
    if(claimGyroSceneFrame(time)) renderGyroGl(gyroPitchDeg, gyroYawDeg, gyroRollDeg);
    // Rendering may already have asked for the next frame; a second request would double them every time.
    if(!gyroSceneView.frame && Date.now() < gyroSceneView.animateUntil){
      gyroSceneView.frame = requestAnimationFrame(draw);
    }
  };
  gyroSceneView.frame = requestAnimationFrame(draw);
}

function freezeGyroSceneCamera(){
  if(gyroSceneView.mode === "free") return;
  gyroSceneView.anchor = {
    x:gyroCameraState.targetX - gyroCameraState.panX,
    y:gyroCameraState.targetY - gyroCameraState.panY,
    z:gyroCameraState.targetZ - gyroCameraState.panZ
  };
  gyroSceneView.mode = "free";
  gyroAutoView.on = false;
  gyroSceneView.autoFrame = false;
  gyroSceneView.userAdjusted = true;
  syncGyroSceneControls();
}

function zoomGyroSceneByFactor(factor){
  if(!Number.isFinite(factor) || factor <= 0) return;
  if(gyroGroundView.wanted){
    gyroGroundView.zoom = clampLocal(gyroGroundView.zoom * factor, 0.35, 6);
    requestGyroSceneRender();
    return;
  }
  const nextDistance = clampLocal(
    gyroCameraState.desiredDistance * factor, getGyroCameraMinDistance(), getGyroCameraMaxDistance()
  );
  if(Math.abs(nextDistance - gyroCameraState.desiredDistance) < 0.00001) return;
  holdGyroManualZoom();
  gyroCameraState.desiredDistance = nextDistance;
  syncGyroSceneControls();
  requestGyroSceneRender();
}

function setGyroScenePreset(preset){
  const poses = {orbit:[GYRO_CAMERA_DEFAULT.yawDeg, GYRO_CAMERA_DEFAULT.pitchDeg], top:[180, 84], side:[270, 0]};
  if(!poses[preset]) return;
  startGyroFocusBlend();
  // Another angle on the vehicle or path keeps the automatic views; leaving the ground or an onboard camera does not.
  if(gyroGroundView.wanted) gyroAutoView.on = false;
  leaveGyroGroundView();
  gyroSceneView.preset = preset;
  gyroSceneView.userAdjusted = true;
  gyroCameraState.yawDeg = preset === "top" && useGyroLaunchPadScene()
    ? GYRO_CAMERA_DEFAULT.yawDeg : poses[preset][0];
  gyroCameraState.pitchDeg = poses[preset][1];
  gyroSceneView.dollyZoom = false;
  gyroSceneView.orbitReferenceDistance = gyroCameraState.distance || gyroCameraState.desiredDistance || 1;
  syncGyroSceneControls();
  requestGyroSceneRender();
}

function bindGyroSceneControls(){
  const controls = document.querySelector(".scene3d-controls");
  if(!controls) return;
  controls.querySelector('[data-gyro-action="grid"]')?.setAttribute("title","1 m 보조 격자 · 5 m 기준 격자");
  const scope = window.Flash7.createScope("scene3d");
  window.Flash7.appScope.add(()=>scope.dispose());
  scope.listen(controls, "click", event=>{
    const button = event.target.closest("[data-gyro-action], [data-gyro-preset], [data-gyro-focus]");
    if(!button || !controls.contains(button)) return;
    event.preventDefault();
    event.stopPropagation();
    if(button.dataset.gyroPreset){ setGyroScenePreset(button.dataset.gyroPreset); return; }
    if(button.dataset.gyroFocus){ setGyroSceneFocus(button.dataset.gyroFocus); return; }
    const action = button.dataset.gyroAction;
    if(action === "zoom-in"){ zoomGyroSceneByFactor(0.8); return; }
    if(action === "zoom-out"){ zoomGyroSceneByFactor(1.25); return; }
    if(action === "expand"){
      setGyroViewportExpanded(!isGyroViewportExpanded());
      syncGyroSceneControls();
      requestGyroSceneRender();
      return;
    }
    if(action === "grid") gyroSceneView.grid = !gyroSceneView.grid;
    else if(action === "follow" && getGyroSceneFocus() === "vehicle") freezeGyroSceneCamera();
    else if(action === "follow" || action === "reset"){
      startGyroFocusBlend();
      leaveGyroGroundView();
      gyroAutoView.on = action === "reset";gyroAutoView.applied = "";
      rebaseGyroSceneOrbit();
      gyroSceneView.dollyZoom = false;
      gyroSceneView.mode = "vehicle";
      gyroSceneView.autoFrame = true;
      gyroCameraState.manualZoomUntilMs = 0;
      gyroCameraState.panX = gyroCameraState.panY = gyroCameraState.panZ = 0;
      if(action === "reset"){
        resetGyroCameraPose(true);
        gyroSceneView.preset = "orbit";
        gyroSceneView.grid = true;
      }
    }
    gyroSceneView.userAdjusted = true;
    syncGyroSceneControls();
    requestGyroSceneRender();
  });
  scope.listen(document, "pointerdown", trackGyroFocusSource, true);
  scope.listen(document, "keydown", trackGyroFocusSource, true);
  scope.listen(document, "keydown", handleGyroSceneSpace, true);
  scope.listen(document, "keyup", handleGyroSceneSpace, true);
  scope.add(()=>{
    if(gyroSceneView.frame) cancelAnimationFrame(gyroSceneView.frame);
    gyroSceneView.frame = 0;
  });
  syncGyroSceneControls();
}
