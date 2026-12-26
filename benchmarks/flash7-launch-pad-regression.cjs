const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
function sourceFunction(file,name){const s=fs.readFileSync('scripts/'+file,'utf8'),start=s.indexOf('    function '+name+'(');assert.ok(start>=0,name);const tail=s.slice(start),next=tail.slice(1).search(/^    (?:async )?function /m);return next<0?tail:tail.slice(0,next+1);}
let clock=1000000;const near=(a,b,t=1e-7)=>assert.ok(Math.abs(a-b)<=t,`${a} != ${b}`),clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
const context=vm.createContext({Date:class extends Date{static now(){return clock;}},console,Math,DEG_TO_RAD:Math.PI/180,RAD_TO_DEG:180/Math.PI,GYRO_TRAIL_BASE_METERS_PER_UNIT:4.2,GYRO_IMU_GRAVITY_MPS2:9.80665,SIM_SAMPLE_HZ:50,GYRO_CAMERA_DEFAULT:{yawDeg:42},
 clampLocal:clamp,normalizeAngleDeg:n=>((n+540)%360)-180,angleDeltaDeg:(a,b)=>((b-a+540)%360)-180,lerpAngleDeg:(a,b,t)=>a+(((b-a+540)%360)-180)*t,
 STATUS_MAP_DEFAULT:{lat:35.15,lon:128.1},simEnabled:true,replaySourceActive:false,replayUiActive:false,devParachuteDrop:false,uiSettings:{selectedMission:'araea_i',countdownSec:10},normalizeSelectedMission:v=>v||'araea_i',getDisplayOperationModeValue:()=> 'flight',getSettingsOperationModeValue:()=> 'flight',normalizeDataModeValue:v=>v,
 isIgniterCheckEnabled:()=>true,safetyModeEnabled:false,cameraStageSeparationManualAt:0,cameraStageSeparationProgress:0,setCameraStageSeparating(){},resetGyroPathTracking(){},stopCountdownAudio(){}});
for(const name of ['vec3Length','vec3Normalize','quatNormalize','quatMul','quatConjugate','quatFromAxisAngle','quatRotateVector','quatFromRenderEuler','quatToMat4','mat4Scale','mat4Translate','mat4Mul','mat4LookAt','mat4Perspective','mat4TransformVec4','createSimState'])vm.runInContext(sourceFunction('flash7-core.js',name),context);
vm.runInContext(fs.readFileSync('scripts/ui/shared/scene3d.js','utf8'),context);vm.runInContext(fs.readFileSync('scripts/ui/shared/scene3d-launch-pad.js','utf8'),context);vm.runInContext(fs.readFileSync('scripts/ui/shared/araea-flight-sim.js','utf8'),context);
for(const name of ['buildSimImuSpecificForce','buildSimSample'])vm.runInContext(sourceFunction('flash7-shell.js',name),context);
context.getGyroCameraMinDistance=()=>.01;
const geometry=vm.runInContext('buildGyroLaunchPadGeometry()',context);near(geometry.railTopM-geometry.railBaseM,5.2);near(Math.min(...geometry.pad.pos.filter((_,i)=>i%3===1)),0);near(Math.max(...geometry.pad.pos.filter((_,i)=>i%3===1)),5.55);assert.ok(geometry.pad.count<2000,'reference structure remains a small static batch');
for(const mesh of [geometry.pad,geometry.guides]){
 assert.equal(mesh.norm.length,mesh.pos.length);assert.equal(mesh.col.length,mesh.count*4);assert.ok(mesh.pos.every(Number.isFinite));
 for(let i=0;i<mesh.pos.length;i+=9){const a=mesh.pos.slice(i,i+3),b=mesh.pos.slice(i+3,i+6),c=mesh.pos.slice(i+6,i+9),u=b.map((n,k)=>n-a[k]),v=c.map((n,k)=>n-a[k]),cross=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]],norm=mesh.norm.slice(i,i+3);near(Math.hypot(...norm),1);assert.ok(cross.reduce((s,n,k)=>s+n*norm[k],0)>0,'face normals agree with the visible winding');}
}
near(vm.runInContext('getGyroLaunchRailTravelM()',context),4.65);assert.equal(vm.runInContext('getGyroLaunchRailState(2.2).lowerEngaged',context),true,'nose clearing the top cannot release the aft guide');assert.equal(vm.runInContext('getGyroLaunchRailState(3.2).phase',context),'CLEARING');assert.equal(vm.runInContext('getGyroLaunchRailState(4.65).phase',context),'FREE');assert.equal(vm.runInContext('getGyroLaunchRailState(0,true).phase',context),'FREE','landing cannot reattach the rocket to the rail');
for(const elevation of [90,88,45,0,-90]){context.elevation=elevation;const axis=vm.runInContext('quatRotateVector(getGyroLaunchVehicleQuat(elevation,34,0),[0,1,0])',context);near(axis[1],Math.sin(elevation*Math.PI/180));near(axis[0],Math.cos(elevation*Math.PI/180)*Math.sin(34*Math.PI/180));near(axis[2],Math.cos(elevation*Math.PI/180)*Math.cos(34*Math.PI/180));}
// Compass azimuth is not axial roll; check the full basis, not just the nose axis.
for(const heading of [0,34,90,180,270]){context.heading=heading;for(const axis of [[1,0,0],[0,1,0],[0,0,1]]){context.axis=axis;const result=vm.runInContext('quatRotateVector(getGyroLaunchVehicleQuat(90,heading,0),axis)',context);result.forEach((n,i)=>near(n,axis[i]));}}
const rolled=vm.runInContext('quatRotateVector(getGyroLaunchVehicleQuat(90,34,15),[1,0,0])',context);near(rolled[0],Math.cos(Math.PI/12));near(rolled[2],-Math.sin(Math.PI/12));
context.frame={current:{x:.04,y:2,z:-.03,ms:50}};context.oldQuaternion=vm.runInContext('getGyroLaunchVehicleQuat(78,120,25)',context);
const locked=vm.runInContext('constrainGyroLaunchRailFrame(frame,oldQuaternion,true)',context);near(context.frame.current.x,0);near(context.frame.current.z,0);near(context.frame.current.y,2);assert.equal(context.frame.current.ms,50);const up=vm.runInContext('quatRotateVector(constrainGyroLaunchRailFrame(frame,oldQuaternion,true),[0,1,0])',context);near(up[1],1);
context.frame.current.x=.4;assert.equal(vm.runInContext('constrainGyroLaunchRailFrame(frame,oldQuaternion,false)',context),context.oldQuaternion);near(context.frame.current.x,.4);
for(const units of [4.2,1000]){context.units=units;context.path={current:{x:0,y:(3.409/2+.05)/units,z:0,ms:1},trailWorldPoints:[{x:0,y:1/units,z:0,ms:1}],bounds:{minX:0,maxX:0,minY:0,maxY:1,minZ:0,maxZ:0},lookTarget:{y:1,x:0,z:0}};const original=context.path.trailWorldPoints;vm.runInContext('positionGyroLaunchPadPath(path,units)',context);const fitted=vm.runInContext('getGyroSceneFlightFrame(path,{bounds:getGyroLaunchPadFrameBounds(units)},3.409/units,1.5)',context);assert.ok(fitted.distance*Math.sin(28*Math.PI/180)>5.55/units*.5,'full-path framing contains the rail and ground, not just the vehicle');near(context.path.current.y*units,3.409/2+.35);near(original[0].y,1/units);}
let uploads=0,deletes=0;context.createGyroArrayBuffer=()=>++uploads;context.gl={STATIC_DRAW:1,deleteBuffer(){deletes++;}};context.buffers=vm.runInContext('createGyroLaunchPadBuffers(gl)',context);assert.equal(uploads,6);vm.runInContext('disposeGyroLaunchPadBuffers(gl,buffers)',context);assert.equal(deletes,6);
const draws=[];context.gyroGl={launchPad:context.buffers};context.drawSolidBatch=(p,n,c,count,model)=>draws.push(model);vm.runInContext('drawGyroLaunchPad(null,{}, {x:0,y:(3.409/2+.35)/4.2,z:0},quatToMat4(getGyroLaunchVehicleQuat(90,34,0)))',context);assert.equal(draws.length,2);
const transform=(m,p)=>[0,1,2].map(i=>m[i]*p[0]+m[4+i]*p[1]+m[8+i]*p[2]+m[12+i]);
const railZ=vm.runInContext('GYRO_LAUNCH_RAIL_DISPLAY_Z',context);
const guideZ=railZ+.0381/2;
for(const height of [.55,2.05]){
 const rail=transform(draws[0],[0,.35+height,guideZ]),guide=transform(draws[1],[0,height-3.409/2,guideZ]);
 rail.forEach((n,i)=>near(n,guide[i]));
}
const railTopPositions=geometry.pad.pos.filter((_,i)=>i%3===0&&geometry.pad.pos[i+1]===geometry.railTopM);
near(Math.min(...railTopPositions),-.0381/2);
near(Math.max(...railTopPositions),.0381/2);

const projectionFor=vm.runInContext('getGyroSceneProjection',context);
const eyeDistanceFor=vm.runInContext('getGyroSceneEyeDistance',context);
const lookAt=vm.runInContext('mat4LookAt',context);
const multiply=vm.runInContext('mat4Mul',context);
const transformPoint=vm.runInContext('mat4TransformVec4',context);
const yaw=42*Math.PI/180,center=[0,(.35+3.409/2)/4.2,0];
for(const [preset,pitchDeg,steep] of [['orbit',28,false],['top',84,false],['custom',82,true]]){
 const pitch=pitchDeg*Math.PI/180,distance=2.856/4.2;
 const projection=projectionFor(distance,1.5,.025,100,preset,steep);
 assert.equal(projection.mode,preset==='orbit'?'perspective':'orthographic');
 const eyeDistance=eyeDistanceFor(distance,projection.mode,4.2),horizontal=Math.cos(pitch)*eyeDistance;
 const view=lookAt([Math.sin(yaw)*horizontal,center[1]+Math.sin(pitch)*eyeDistance,Math.cos(yaw)*horizontal],center,[0,1,0]);
 const viewProjection=multiply(projection.matrix,view);
 for(const point of [[0,.35/4.2,0],[0,3.759/4.2,0],transform(draws[0],[0,geometry.railBaseM,railZ]),transform(draws[0],[0,geometry.railTopM,railZ])]){
   const [screenX,,,w]=transformPoint(viewProjection,...point,1);
   near(screenX/w,0);
   assert.ok(-transformPoint(view,...point,1)[2]>.025,'the rail stays in front of the camera near plane');
 }
 const left=transformPoint(viewProjection,...transform(draws[0],[-1.1,.07,.63]),1);
 const right=transformPoint(viewProjection,...transform(draws[0],[1.1,.07,.63]),1);
 near(left[0]/left[3],-right[0]/right[3]);
}

const sim=()=>vm.runInContext('simState',context);
vm.runInContext('simState=createSimState()',context);let sample=vm.runInContext('buildSimSample()',context);near(sample.gp,90);sim().st=1;sim().countdownStartMs=clock;sim().countdownTotalMs=10000;
let sawLocked=false,exit=null,peak=0,sawFreeMotion=false;
for(let tick=0;tick<18000;tick++){
 clock+=20;sample=vm.runInContext('buildSimSample()',context);peak=Math.max(peak,sample.alt_m);
 if(sim().flightStartMs!=null&&sim().railExitMs==null){sawLocked=true;near(sim().posE,0);near(sim().posN,0);near(sample.gp,90);near(sample.gr,0);assert.ok(sample.alt_m<4.65);}
 if(sim().railExitMs!=null){if(exit===null)exit=sim().railExitMs;assert.equal(sim().railExitMs,exit);assert.ok(sim().railExitSpeedMps>0);if(sim().posE>0)sawFreeMotion=true;}
 if(sim().landed)break;
}
assert.ok(sawLocked&&exit!==null&&sawFreeMotion,'actual simulation transitions from constrained rail travel into free flight');assert.ok(Math.abs(peak-3048)<3,'rail guidance preserves the closed-loop 10,000 ft flight');assert.equal(sim().stageSeparated,false);assert.equal(sim().landed,true);assert.equal(sim().railExitMs,exit,'descent and touchdown cannot reset rail departure');
vm.runInContext('simState=createSimState()',context);assert.equal(sim().railExitMs,null,'restarting restores the initial guide state');context.uiSettings.selectedMission='pioneer_i';sample=vm.runInContext('buildSimSample()',context);near(sample.gp,88.6);assert.equal(sim().railExitMs,null,'legacy missions retain their own launch behavior');
console.log('FLASH7 launch pad: PASS (metric rail geometry, guides and full departure, upward mesh axis, full-basis heading/roll separation, pad-guide alignment, buffer cleanup, actual countdown/rail/free-flight/landing, 10,000 ft target, reset and legacy isolation)');
