const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
function sourceFunction(file,name){const s=fs.readFileSync('scripts/'+file,'utf8'),start=s.indexOf('    function '+name+'(');assert.ok(start>=0,name);const tail=s.slice(start),next=tail.slice(1).search(/^    (?:async )?function /m);return next<0?tail:tail.slice(0,next+1);}
let clock=1000000;const near=(a,b,t=1e-7)=>assert.ok(Math.abs(a-b)<=t,`${a} != ${b}`),clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
const context=vm.createContext({ARAEA_PYRO:{ignition:1,drogue:2,main:3},Date:class extends Date{static now(){return clock;}},console,Math,DEG_TO_RAD:Math.PI/180,RAD_TO_DEG:180/Math.PI,GYRO_TRAIL_BASE_METERS_PER_UNIT:4.2,GYRO_IMU_GRAVITY_MPS2:9.80665,SIM_SAMPLE_HZ:50,GYRO_CAMERA_DEFAULT:{yawDeg:42},
 clampLocal:clamp,normalizeAngleDeg:n=>((n+540)%360)-180,angleDeltaDeg:(a,b)=>((b-a+540)%360)-180,lerpAngleDeg:(a,b,t)=>a+(((b-a+540)%360)-180)*t,
 SIM_LAUNCH_SITE:{lat:31.04981,lon:-103.54731,altM:894},simEnabled:true,isReplayDataSourceActive:false,isReplayScreenActive:false,devParachuteDrop:false,uiSettings:{selectedMission:'araea_i',countdownSec:10},normalizeSelectedMission:v=>v||'araea_i',getDisplayOperationModeValue:()=> 'flight',getSettingsOperationModeValue:()=> 'flight',normalizeDataModeValue:v=>v,
 isIgniterCheckEnabled:()=>true,safetyModeEnabled:false,cameraStageSeparationManualAt:0,cameraStageSeparationProgress:0,setCameraStageSeparating(){},resetGyroPathTracking(){},stopCountdownAudio(){}});
for(const name of ['vec3Length','vec3Normalize','quatNormalize','quatMul','quatConjugate','quatFromAxisAngle','quatRotateVector','quatFromRenderEuler','quatToMat4','mat4Scale','mat4Translate','mat4Mul','mat4LookAt','mat4Perspective','mat4TransformVec4','createSimState'])vm.runInContext(sourceFunction('flash7-core.js',name),context);
vm.runInContext(fs.readFileSync('scripts/ui/shared/scene3d.js','utf8'),context);vm.runInContext(fs.readFileSync('scripts/ui/shared/scene3d-launch-pad.js','utf8'),context);vm.runInContext(fs.readFileSync('scripts/ui/shared/araea-flight-sim.js','utf8'),context);
for(const name of ['buildSimImuSpecificForce','updateSimSequence','getSimFlightProfile','startSimFlightPhysics','getSimForwardSpeedTarget','getSimWind','getSimVerticalAcceleration','getSimPitchTarget','getSimRollRate','stepSimFlight','readSimMotionSensors','readSimGps','readSimMotorSensors','runSimFlight','readSimPadSensors','updateSimFlightPhase','updateSimStageSeparation','buildSimSample'])vm.runInContext(sourceFunction('flash7-shell.js',name),context);
context.getGyroCameraMinDistance=()=>.01;
const geometry=vm.runInContext('buildGyroLaunchPadGeometry()',context);near(geometry.railTopM-geometry.railBaseM,5.2);near(Math.min(...geometry.pad.pos.filter((_,i)=>i%3===1)),0);near(Math.max(...geometry.pad.pos.filter((_,i)=>i%3===1)),5.55);assert.ok(geometry.pad.count<2000,'reference structure remains a small static batch');
for(const mesh of [geometry.pad,geometry.guides]){
 assert.equal(mesh.norm.length,mesh.pos.length);assert.equal(mesh.col.length,mesh.count*4);assert.ok(mesh.pos.every(Number.isFinite));
 for(let i=0;i<mesh.pos.length;i+=9){const a=mesh.pos.slice(i,i+3),b=mesh.pos.slice(i+3,i+6),c=mesh.pos.slice(i+6,i+9),u=b.map((n,k)=>n-a[k]),v=c.map((n,k)=>n-a[k]),cross=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]],norm=mesh.norm.slice(i,i+3);near(Math.hypot(...norm),1);assert.ok(cross.reduce((s,n,k)=>s+n*norm[k],0)>0,'face normals agree with the visible winding');}
}
near(vm.runInContext('getGyroLaunchRailTravelM()',context),4.65);assert.equal(vm.runInContext('getGyroLaunchRailState(2.2).lowerEngaged',context),true,'nose clearing the top cannot release the aft guide');assert.equal(vm.runInContext('getGyroLaunchRailState(3.2).phase',context),'CLEARING');assert.equal(vm.runInContext('getGyroLaunchRailState(4.65).phase',context),'FREE');assert.equal(vm.runInContext('getGyroLaunchRailState(0,true).phase',context),'FREE','landing cannot reattach the rocket to the rail');
for(const elevation of [90,88,45,0,-90]){context.elevation=elevation;const axis=vm.runInContext('quatRotateVector(getGyroLaunchVehicleQuat(elevation,34,0),[0,1,0])',context);near(axis[1],Math.sin(elevation*Math.PI/180));near(axis[0],-Math.cos(elevation*Math.PI/180)*Math.sin(34*Math.PI/180));near(axis[2],Math.cos(elevation*Math.PI/180)*Math.cos(34*Math.PI/180));}
// Compass azimuth is not axial roll; check the full basis, not just the nose axis.
for(const heading of [0,34,90,180,270]){context.heading=heading;for(const axis of [[1,0,0],[0,1,0],[0,0,1]]){context.axis=axis;const result=vm.runInContext('quatRotateVector(getGyroLaunchVehicleQuat(90,heading,0),axis)',context);result.forEach((n,i)=>near(n,axis[i]));}}
const rolled=vm.runInContext('quatRotateVector(getGyroLaunchVehicleQuat(90,34,15),[1,0,0])',context);near(rolled[0],Math.cos(Math.PI/12));near(rolled[2],-Math.sin(Math.PI/12));
context.frame={current:{x:.04,y:2,z:-.03,ms:50}};context.oldQuaternion=vm.runInContext('getGyroLaunchVehicleQuat(78,120,25)',context);
const locked=vm.runInContext('constrainGyroLaunchRailFrame(frame,oldQuaternion,true)',context);near(context.frame.current.x,0);near(context.frame.current.z,0);near(context.frame.current.y,2);assert.equal(context.frame.current.ms,50);const up=vm.runInContext('quatRotateVector(constrainGyroLaunchRailFrame(frame,oldQuaternion,true),[0,1,0])',context);near(up[1],1);
context.frame.current.x=.4;assert.equal(vm.runInContext('constrainGyroLaunchRailFrame(frame,oldQuaternion,false)',context),context.oldQuaternion);near(context.frame.current.x,.4);
for(const units of [4.2,1000]){context.units=units;context.path={current:{x:0,y:(3.416/2+.05)/units,z:0,ms:1},trailWorldPoints:[{x:0,y:1/units,z:0,ms:1}],bounds:{minX:0,maxX:0,minY:0,maxY:1,minZ:0,maxZ:0},lookTarget:{y:1,x:0,z:0}};const original=context.path.trailWorldPoints;vm.runInContext('positionGyroLaunchPadPath(path,units)',context);const fitted=vm.runInContext('getGyroSceneFlightFrame(path,{bounds:getGyroLaunchPadFrameBounds(units)},3.416/units,1.5)',context);assert.ok(fitted.distance*Math.sin(28*Math.PI/180)>5.55/units*.5,'full-path framing contains the rail and ground, not just the vehicle');near(context.path.current.y*units,3.416/2+.35);near(original[0].y,1/units);}
// Simulated travel 14 m east / 20 m north must appear at -x (east), +z (north).
context.path={current:{x:9,y:1,z:9,ms:300},trailWorldPoints:[{x:0,y:0,z:0,ms:100},{x:5,y:1,z:5,ms:200}],bounds:{minX:0,maxX:9,minY:0,maxY:1,minZ:0,maxZ:9},lookTarget:{x:0,y:1,z:0}};context.units=4.2;
vm.runInContext("simState.groundTrack=[{ms:100,east:0,north:0},{ms:300,east:14*4.2,north:20*4.2}]",context);
vm.runInContext('positionGyroLaunchPadPath(path,units)',context);near(context.path.current.x,-14);near(context.path.current.z,20);near(context.path.trailWorldPoints[1].x,-7);near(context.path.trailWorldPoints[1].z,10);near(context.path.bounds.minX,-14);near(context.path.bounds.maxZ,20);vm.runInContext("simState.groundTrack=[]",context);
let uploads=0,deletes=0;context.createGyroArrayBuffer=()=>++uploads;context.gl={STATIC_DRAW:1,deleteBuffer(){deletes++;}};context.buffers=vm.runInContext('createGyroLaunchPadBuffers(gl)',context);assert.equal(uploads,9);vm.runInContext('disposeGyroLaunchPadBuffers(gl,buffers)',context);assert.equal(deletes,9);
const draws=[];context.gyroGl={launchPad:context.buffers};context.drawSolidBatch=(p,n,c,count,model)=>draws.push(model);vm.runInContext('drawGyroLaunchPad(null,{}, {x:0,y:(3.416/2+.35)/4.2,z:0},quatToMat4(getGyroLaunchVehicleQuat(90,34,0)))',context);assert.equal(draws.length,2);
const transform=(m,p)=>[0,1,2].map(i=>m[i]*p[0]+m[4+i]*p[1]+m[8+i]*p[2]+m[12+i]);
const railZ=vm.runInContext('GYRO_LAUNCH_RAIL_DISPLAY_Z',context);
const guideZ=railZ+.0381/2;
for(const height of [.55,2.05]){
 const rail=transform(draws[0],[0,.35+height,guideZ]),guide=transform(draws[1],[0,height-3.416/2,guideZ]);
 rail.forEach((n,i)=>near(n,guide[i]));
}
// The home view hides the pad but keeps the rocket exactly where the rail holds it in standby.
context.getGyroRocketActualHeightM=()=>3.416;context.GYRO_ROCKET_TARGET_LENGTH=1.56;
context.welcomeSimulationMode='flight';context.gyroRocketMeshKey='araea_i';
context.document={getElementById:()=>null,documentElement:{getAttribute:()=> 'dark'}};
const homeDraws=[];context.drawSolidBatch=(p,n,c,count,model)=>homeDraws.push(model);
Object.assign(context.gyroGl,{gl:{clearColor(){},clear(){},enable(){},depthFunc(){},blendFunc(){}},width:600,height:500,
 loadedRocketKey:'araea_i',solid:{rocketVisualCenter:[0,0,0],rocketCount:3},proj:[1]});
vm.runInContext(sourceFunction('flash7-core.js','renderWelcomeVehiclePreview'),context);
context.drawWelcomeStudio=()=>{};context.gyroGl.canvas={clientWidth:600,clientHeight:500};
vm.runInContext('renderWelcomeVehiclePreview()',context);assert.equal(homeDraws.length,1,'home draws the rocket without the launch pad or guides');
near(homeDraws[0][13],(.35+3.416/2)/4.2);near(homeDraws[0][5]*1.56,3.416/4.2);
assert.ok(context.gyroGl.welcomeCamera);assert.deepEqual(context.gyroGl.proj,[1]);
const railTopPositions=geometry.pad.pos.filter((_,i)=>i%3===0&&geometry.pad.pos[i+1]===geometry.railTopM);
near(Math.min(...railTopPositions),-.0381/2);
near(Math.max(...railTopPositions),.0381/2);

const projectionFor=vm.runInContext('getGyroSceneProjection',context);
const eyeDistanceFor=vm.runInContext('getGyroSceneEyeDistance',context);
const lookAt=vm.runInContext('mat4LookAt',context);
const multiply=vm.runInContext('mat4Mul',context);
const transformPoint=vm.runInContext('mat4TransformVec4',context);
const yaw=42*Math.PI/180,center=[0,(.35+3.416/2)/4.2,0];
for(const [preset,pitchDeg,steep] of [['orbit',28,false],['top',84,true],['custom',82,true]]){
 const pitch=pitchDeg*Math.PI/180,distance=2.856/4.2;
 const projection=projectionFor(distance,1.5,.025,100,steep);
 assert.equal(projection.mode,preset==='orbit'?'perspective':'orthographic');
 const eyeDistance=eyeDistanceFor(distance,projection.mode,4.2),horizontal=Math.cos(pitch)*eyeDistance;
 const view=lookAt([Math.sin(yaw)*horizontal,center[1]+Math.sin(pitch)*eyeDistance,Math.cos(yaw)*horizontal],center,[0,1,0]);
 const viewProjection=multiply(projection.matrix,view);
 for(const point of [[0,.35/4.2,0],[0,3.766/4.2,0],transform(draws[0],[0,geometry.railBaseM,railZ]),transform(draws[0],[0,geometry.railTopM,railZ])]){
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
let sawLocked=false,exit=null,peak=0,sawFreeMotion=false;const steps=[],entered={},tilt={};
for(let tick=0;tick<18000;tick++){
 clock+=20;sample=vm.runInContext('buildSimSample()',context);peak=Math.max(peak,sample.alt_m);
 if(sim().flightStartMs!=null&&sim().railExitMs==null){sawLocked=true;near(sim().posE,0);near(sim().posN,0);near(sample.gp,90);near(sample.gr,0);assert.ok(sample.alt_m<4.65);}
 if(sim().railExitMs!=null){if(exit===null)exit=sim().railExitMs;assert.equal(sim().railExitMs,exit);assert.ok(sim().railExitSpeedMps>0);if(sim().posE>0)sawFreeMotion=true;}
 if(sample.flight_step!==steps.at(-1)){steps.push(sample.flight_step);entered[sample.flight_step]={sample,previous:entered.last,ms:clock,sim:{...sim()}};}entered.last=sample;
 if(sim().flightStartMs!=null&&!sim().landed){const left=sim().apogeeMs==null&&sample.flight_phase==='COASTING'?sample.vertical_speed_mps:null;
  if(left!==null&&left<50)tilt.near??=sample.gp;if(left!==null&&left<20)tilt.half??=sample.gp;
  if(sim().apogeeMs!=null)tilt.apogee??=sample.gp;if(sim().drogueDeployed)tilt.drogue??=sample.gp;
  if(sim().drogueDeployed&&clock-sim().drogueDeployedMs>3000)tilt.hanging??=sample.gp;}
 if(sim().landed)break;
}
// The fins hold the nose on the flight path: upright while fast, half over two seconds before apogee, lying at apogee,
// nose-down until the Drogue, and then the booster hangs below it.
assert.ok(entered.braking.sample.gp>84,'still steep while fast');near(tilt.near,69,3);near(tilt.half,49,4);near(tilt.apogee,8,5);assert.ok(tilt.drogue<-10&&tilt.drogue>-30,'nose-down before the Drogue: '+tilt.drogue);near(tilt.hanging,78,3);
// The flight passes the states of PDR p.93 in order (the simulated motor lights at T-0) and reports its ejections like a board.
assert.deepEqual(steps,['count','powered','coasting','braking','apogee','drogue-ejection','drogue-descent','main-ejection','main-descent','landed']);
near((entered.braking.ms-entered.coasting.ms)/1000,1,.05);
near((entered['drogue-ejection'].sim.drogueDeployedMs-entered.apogee.sim.apogeeMs)/1000,1,.021);
assert.ok(entered['main-ejection'].sample.alt_m<=457.2&&entered['main-ejection'].sample.alt_m>455,'main at 1,500 ft');
near(entered['main-ejection'].previous.vertical_speed_mps,-24.8,.05);near(entered.landed.previous.vertical_speed_mps,-6.1,2);assert.ok(Math.abs(entered.landed.previous.vertical_speed_mps)<6.1);
for(const [name,deployment] of [['powered',1],['apogee',1],['drogue-ejection',2],['drogue-descent',2],['main-ejection',3],['landed',3]]){assert.equal(entered[name].sample.deployment_state,deployment,name);assert.equal(entered[name].sample.deployment_flags,1,'no failure and no two-stage bits');}
assert.ok(sawLocked&&exit!==null&&sawFreeMotion,'actual simulation transitions from constrained rail travel into free flight');assert.ok(Math.abs(peak-3048)<3,'rail guidance preserves the closed-loop 10,000 ft flight');assert.equal(sim().stageSeparated,false);assert.equal(sim().landed,true);assert.equal(sim().railExitMs,exit,'descent and touchdown cannot reset rail departure');
// A background tab ticks once a second (later once a minute): the flight must be where the clock says, not frozen.
const flyFor=(seconds,tickMs)=>{vm.runInContext('simState=createSimState()',context);sim().st=1;sim().countdownStartMs=clock;sim().countdownTotalMs=2500;const end=clock+seconds*1000;let s;while(clock<end){clock=Math.min(end,clock+tickMs);s=vm.runInContext('buildSimSample()',context);}return {alt:s.alt_m,landed:sim().landed,main:sim().mainDeployed,start:end-sim().flightStartMs,east:sim().posE};};
for(const seconds of [5,40,110]){const live=flyFor(seconds,20);for(const tick of [1000,60000]){const hidden=flyFor(seconds,tick);assert.ok(Math.abs(hidden.alt-live.alt)<Math.max(3,live.alt*.01),`${seconds}s at ${tick}ms: ${hidden.alt} vs ${live.alt}`);near(hidden.start,live.start,30);assert.equal(hidden.main,live.main);}}
assert.equal(flyFor(400,60000).landed,true,'a flight finishes in the background');
vm.runInContext('simState=createSimState()',context);assert.equal(sim().railExitMs,null,'restarting restores the initial guide state');context.uiSettings.selectedMission='pioneer_i';sample=vm.runInContext('buildSimSample()',context);near(sample.gp,88.6);assert.equal(sample.flight_step,null,'other missions keep their own phases');assert.equal(sim().railExitMs,null,'legacy missions retain their own launch behavior');
console.log('FLASH7 launch pad: PASS (metric rail geometry, guides and full departure, upward mesh axis, full-basis heading/roll separation, pad-guide alignment, buffer cleanup, actual countdown/rail/free-flight/landing, 10,000 ft target, reset and legacy isolation)');
