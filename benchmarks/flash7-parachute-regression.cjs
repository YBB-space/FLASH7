const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const near=(a,b,t=1e-6)=>assert.ok(Math.abs(a-b)<=t,`${a} != ${b}`),core=fs.readFileSync('scripts/flash7-core.js','utf8');
const c=vm.createContext({console,Math,Date,DEG_TO_RAD:Math.PI/180,clampLocal:(n,a,b)=>Math.max(a,Math.min(b,n)),GYRO_TRAIL_BASE_METERS_PER_UNIT:4.2,GYRO_ROCKET_TARGET_LENGTH:1.56,
 GYRO_CAMERA_DEFAULT:{yawDeg:222},getGyroRocketActualHeightM:()=>3.416,gyroRocketMeshKey:'araea_i',gyroGl:{recovery:{}},simEnabled:false,isReplayDataSourceActive:false,isReplayScreenActive:false,
 parachuteDeployLatched:false,parachuteDeployChannel:0,missionAlarmSignalsPrimaryDeployment:()=>false,missionAlarmSignalsSecondaryDeployment:()=>false,simState:{}});
for(const name of ['vec3Sub','vec3Cross','vec3Length','vec3Normalize','mat4LookAt','mat4Perspective','quatNormalize','quatSlerpShortest','quatMul','quatFromAxisAngle','quatRotateVector']){
 const tail=core.slice(core.indexOf('    function '+name+'(')),next=tail.slice(1).search(/^    (?:async )?function /m);vm.runInContext(tail.slice(0,next+1),c);
}
for(const file of ['scene3d-environment','scene3d','scene3d-motion','scene3d-terrain','scene3d-trail','scene3d-landing','scene3d-ground-view','scene3d-auto-view','scene3d-parachute'])vm.runInContext(fs.readFileSync(`scripts/ui/shared/${file}.js`,'utf8'),c);
const run=(code,args={})=>{Object.assign(c,args);return vm.runInContext(code,c);},length=(a,b)=>Math.hypot(...a.map((n,i)=>n-b[i]));

// Splitting keeps the whole surface: nothing crosses the joint and no area is lost.
const area=mesh=>{let sum=0;for(let i=0;i<mesh.count;i+=3){const p=n=>Array.from(mesh.pos.slice((i+n)*3,(i+n)*3+3)),a=p(0),u=p(1).map((n,k)=>n-a[k]),v=p(2).map((n,k)=>n-a[k]);sum+=Math.hypot(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0])/2;}return sum;};
const tube={pos:[],norm:[],col:[],count:0};
for(let i=0;i<24;i++){const [a,b]=[i,i+1].map(n=>[Math.cos(n/12*Math.PI)*.035,Math.sin(n/12*Math.PI)*.035]);
 for(const p of [[a[0],-.78,a[1]],[a[0],.78,a[1]],[b[0],.78,b[1]],[a[0],-.78,a[1]],[b[0],.78,b[1]],[b[0],-.78,b[1]]]){tube.pos.push(...p);tube.norm.push(p[0]/.035,0,p[2]/.035);tube.col.push(1,1,1,1);tube.count++;}}
const parts=run('splitGyroMeshAtHeight(tube,.01)',{tube});near(area(parts.forward)+area(parts.aft),area(tube),1e-9);near(parts.radius,.035,1e-3);
assert.ok(parts.forward.pos.every((n,i)=>i%3!==1||n>=.01-1e-9)&&parts.aft.pos.every((n,i)=>i%3!==1||n<=.01+1e-9));assert.equal(parts.aft.col.length,parts.aft.count*4);

// Joints of the PDR layout (p.128-130) at tube ends of the 3D file: 922 and 1,989 of 3,409 mm, scaled to 3,416 mm.
const drogueJoint=run('getGyroDrogueJointM()'),mainJoint=run('getGyroMainJointM()'),half=1.708;near(half-drogueJoint,1989*3416/3409/1000,1e-3);near(half-mainJoint,922*3416/3409/1000,1e-3);
// Pose: starts joined, moves continuously. The booster hangs at the displayed position.
const pose=(deployed,main=-1,landed=-1,simulated=true,q=[1,0,0,0],center=[0,500,0])=>run('getGyroRecoveryPose(times,center,q)',{times:{deployed,main,landed,simulated},center,q});
const axis=q=>run('quatRotateVector(q,[0,1,0])',{q}),point=(section,h)=>section.center.map((n,i)=>n+axis(section.quaternion)[i]*h),noseHalf=(half-mainJoint)/2;
const noseEnd=p=>point(p.forward,-noseHalf),gapDrogue=p=>length(point(p.aft,drogueJoint),point(p.middle,drogueJoint)),gapMain=p=>length(point(p.middle,mainJoint),noseEnd(p));
const joined=pose(0);assert.deepEqual([...joined.aft.center],[0,500,0]);near(gapDrogue(joined),0);near(gapMain(joined),0);near(joined.forward.center[1],500+(mainJoint+half)/2,1e-6);
let previous=joined;for(let t=1/60;t<6;t+=1/60){const next=pose(t);for(const part of ['middle','forward'])assert.ok(length(next[part].center,previous[part].center)<.16,'sections never jump');near(gapMain(next),0,1e-6);
 assert.ok(next.canopies.every(k=>Number.isFinite(k.radiusM)&&k.radiusM<.48));previous=next;}
// Drogue: between the avionics bay and the booster. The upper airframe stays whole and hangs nose-down, clear of the booster.
const hung=pose(6);assert.deepEqual([...hung.aft.quaternion],[1,0,0,0]);assert.equal(hung.canopies.length,1);assert.equal(hung.cords.length,2);assert.equal(hung.mainRing,null);
assert.ok(axis(hung.middle.quaternion)[1]<-.95&&axis(hung.forward.quaternion)[1]<-.95,'nose hangs down');assert.ok(hung.canopies[0].skirt[1]>hung.ring[1]+1);assert.deepEqual([...hung.canopies[0].anchor],[...hung.ring]);
near(length(point(hung.aft,drogueJoint),hung.ring),3.15,.02);near(length(point(hung.middle,drogueJoint),hung.ring),1.05,.01);assert.ok(point(hung.forward,noseHalf)[1]>point(hung.aft,drogueJoint)[1]);
near(3.15/1.05,30/10);near(run('GYRO_RECOVERY.mainBayCordM/GYRO_RECOVERY.mainNoseCordM'),20/10);
// Main: between the nose with the payload and the main bay. It starts joined and never jumps.
near(gapMain(pose(20,0)),0,1e-6);assert.ok(gapMain(pose(20,.3))>.8);
for(let m=0,last=pose(20);m<6;m+=1/60){const next=pose(20+m,m);for(const part of ['forward','middle'])assert.ok(length(next[part].center,last[part].center)<.16,part+' never jumps '+m);assert.ok(length(next.ring,last.ring)<.16);last=next;}
const main=pose(90,6);assert.equal(main.canopies.length,2);assert.equal(main.cords.length,4);assert.deepEqual([...main.aft.center],[0,500,0]);
assert.ok(main.canopies[0].radiusM>1.08&&main.canopies[0].radiusM<1.26&&main.canopies[1].radiusM<.19,'a 96 in main; the spent 30 in drogue is limp');
assert.deepEqual([...main.canopies[0].anchor],[...main.mainRing]);assert.deepEqual([...main.canopies[1].anchor],[...main.ring]);
// From top to bottom: main, nose (nose-down) and bay (upright again), drogue swivel, booster.
assert.ok(axis(main.forward.quaternion)[1]<-.95&&axis(main.middle.quaternion)[1]>.95);
const heights=[main.canopies[0].skirt[1],main.mainRing[1],point(main.middle,mainJoint)[1],point(main.middle,drogueJoint)[1],main.ring[1],point(main.aft,drogueJoint)[1]];assert.ok(heights.every((h,i)=>!i||h<heights[i-1]),'order of the PDR '+heights);
near(length(noseEnd(main),main.mainRing),1.05,.01);near(length(point(main.middle,mainJoint),main.mainRing),2.1,.01);near(length(point(main.middle,drogueJoint),main.ring),1.05,.01);
// Nothing passes through anything else while the parts turn over.
const line=(a,b)=>Array.from({length:21},(_,i)=>a.map((n,k)=>n+(b[k]-n)*i/20)),apart=(a,b)=>Math.min(...a.flatMap(p=>b.map(q=>length(p,q))));
for(let m=-1.95;m<5;m+=1/30){const p=m<0?pose(m+1.95):pose(20+m,m),booster=line(point(p.aft,-half),point(p.aft,drogueJoint)),nose=line(noseEnd(p),point(p.forward,noseHalf)),bay=line(point(p.middle,drogueJoint),point(p.middle,mainJoint));
 if(m>=0||m>-1.6){assert.ok(apart(booster,nose)>.16,`nose touches the booster at ${m}`);if(m>=0||m>-1.4)assert.ok(apart(booster,bay)>.16,`bay touches the booster at ${m}`);}
 if(m>.25)assert.ok(apart(nose,bay)>.16,`nose touches the bay at ${m}: ${apart(nose,bay)}`);}
// The two canopies never touch and the drogue never jumps.
for(let m=0,last=null;m<4;m+=1/30){const [big,small]=pose(20+m,m).canopies,mesh=k=>{const p=run('buildGyroCanopyGeometry(canopy)',{canopy:k}).pos,out=[];for(let i=0;i<p.length;i+=27)out.push(p.slice(i,i+3));return out;},b=mesh(small);
 let gapM=9;for(const p of mesh(big))for(const q of b)gapM=Math.min(gapM,length(p,q));assert.ok(gapM>.05,`canopies touch at ${m.toFixed(2)} s: ${gapM}`);if(last)assert.ok(length(small.skirt,last)<.3);last=small.skirt;}
const opening=pose(20,0);assert.ok(length(opening.canopies[0].skirt,point(opening.middle,mainJoint))<.05,'the main canopy leaves the forward gap');
// A received attitude belongs to the avionics bay, which keeps it; the booster hangs level below the drogue.
const tilted=run('quatFromAxisAngle([1,0,0],1.2)');for(const args of [[5],[5,3]]){const live=pose(args[0],args[1]??-1,-1,false,tilted);assert.deepEqual([...live.middle.quaternion],[...tilted]);assert.ok(axis(live.aft.quaternion)[1]>.99);}
near(gapMain(pose(5,-1,-1,false,tilted)),0,1e-6);assert.deepEqual([...pose(0,-1,-1,false,tilted).aft.quaternion].map(n=>+n.toFixed(9)),[...tilted].map(n=>+n.toFixed(9)));
// Touchdown: motion continues, then everything rests on the ground.
const ground=[0,1.758,0];for(const m of [-1,20])for(const simulated of [true,false]){
 const at=l=>pose(120,m,l,simulated,[1,0,0,0],ground);let last=pose(120,m,-1,simulated,[1,0,0,0],ground);
 for(let l=0;l<9;l+=1/60){const next=at(l);for(const part of ['aft','middle','forward'])assert.ok(length(next[part].center,last[part].center)<.16,`${part} jumps at touchdown +${l.toFixed(2)}`);last=next;}
 for(const [part,a,b]of [['aft',-half,drogueJoint],['middle',drogueJoint,mainJoint],['forward',-noseHalf,noseHalf]])for(const h of [a,b])assert.ok(point(last[part],h)[1]>.05,part+' never sinks in');
 assert.ok(Math.abs(axis(last.aft.quaternion)[1])<.05);
 if(simulated)for(const [part,h]of [['middle',drogueJoint],['forward',0]]){assert.ok(Math.abs(axis(last[part].quaternion)[1])<.08&&point(last[part],h)[1]<.3,part+' lies on the ground');}
 for(const canopy of last.canopies){const mesh=run('buildGyroCanopyGeometry(canopy)',{canopy});assert.ok(mesh.pos.every((n,i)=>i%3!==1||(n>0&&n<.9)),'collapsed canopy lies on the ground');}
}
for(const canopy of main.canopies){const mesh=run('buildGyroCanopyGeometry(canopy)',{canopy});assert.equal(mesh.pos.length,mesh.count*3);assert.equal(mesh.rim.length,canopy.gores);assert.ok([...mesh.pos,...mesh.norm].every(Number.isFinite));}

// Live signals: commanded deployment, reported servo failure, relay-only boards and the next countdown.
const signal=(data,now)=>run('updateGyroRecoverySignals(data,now)',{data,now}),times=now=>run('getGyroRecoveryTimes(now)',{now});
signal({deployment_state:0,flight_phase_code:2},1000);assert.equal(times(1000),null);
signal({deployment_state:2,deployment_flags:8,flight_phase_code:3},1500);assert.equal(times(1500),null,'a failed primary servo separates nothing');
signal({deployment_state:2,flight_phase_code:3},2000);near(times(3000).deployed,1);assert.equal(times(3000).main,-1);
signal({deployment_state:3,deployment_flags:64,flight_phase_code:3},4000);assert.equal(times(4500).main,-1,'a failed second ejection opens no main');
signal({deployment_state:3,deployment_flags:32,flight_phase_code:3},5000);near(times(6000).main,1,1e-6);signal({deployment_state:3,flight_phase_code:4},9000);near(times(9500).landed,.5);
signal({deployment_state:0,flight_phase_code:0,st:0},9900);assert.equal(times(9900),null,'preflight restores the joined vehicle');
Object.assign(c,{parachuteDeployLatched:true,parachuteDeployChannel:2});signal({st:0},20000);c.parachuteDeployLatched=false;signal({st:0},50000);near(times(50000).deployed,30,1e-6);
Object.assign(c,{parachuteDeployLatched:true,parachuteDeployChannel:3});signal({st:0},51000);near(times(52000).main,1);c.parachuteDeployLatched=false;signal({st:1},60000);assert.equal(times(60000),null);
Object.assign(c,{simEnabled:true,simState:{drogueDeployed:true,drogueDeployedMs:1000,mainDeployed:false,landed:false}});near(times(3000).deployed,2);c.simEnabled=false;assert.equal(times(3000),null,'simulator state never leaks into a live session');
c.gyroRocketMeshKey='assembly';c.simEnabled=true;assert.equal(times(3000),null,'two-stage missions keep their own separation');

// Landing marker: recovery estimate only, east is -x, hidden until it means a place and after touchdown.
c.window={Flash7:{recovery:require('../scripts/ui/shared/recovery-estimator.js')}};
const origin={lat:35,lon:128},moved=c.window.Flash7.recovery.moved(origin,300,-200),show=(landing,now)=>run('setGyroLandingEstimate({landing});stepGyroLandingMarker(origin,now)',{landing,origin,now});
assert.equal(show(null,1000),null);assert.equal(show({...moved,etaSec:900,radiusM:5400,state:'provisional'},1100),null);assert.equal(show({...moved,etaSec:0,radiusM:20,state:'reported'},1200),null);
const mark=show({...moved,etaSec:60,radiusM:300,state:'descent'},1300);near(mark.east,300,.5);near(mark.north,-200,.5);
assert.equal(run('setGyroLandingEstimate(null);stepGyroLandingMarker(null,2000)')?.opacity>0,false,'no marker without a GPS origin');
const spot=run('getGyroLandingGroundPoint(300,-200,4,(e,n)=>80)');near(spot.x,-75);near(spot.z,-50);near(spot.y,80.05/4);
// The pad's floor lines follow the estimate, then stay under the landed vehicle; none beside the pad or from far away.
const lines=(east,north,footprint)=>run('buildGyroLandingGridLines({east,north,opacity:1},footprint,4,()=>0)',{east,north,footprint});
assert.equal(lines(300,-200,.01).length,66);assert.equal(lines(300,-200,.1).length,14,'only the 5 m lines from farther away');assert.equal(lines(300,-200,2).length,0);assert.equal(lines(3,4,.01).length,0);
const middle=lines(300,-200,.01).find(line=>Math.max(...line.alpha)>.4);near(middle.alpha[0],0);near(middle.points[8].x,-75);near(middle.points[8].z,-50);
const gridAt=(state,now)=>run('setGyroLandingEstimate({landing});var m=stepGyroLandingMarker(origin,now);Object.assign({},stepGyroLandingGrid(m,{east:40,north:50}))',{landing:state&&{...moved,etaSec:0,radiusM:20,state},origin,now});
let laid=gridAt('descent',5000);laid=gridAt('descent',5200);near(laid.east,300,2);for(let t=5400;t<9000;t+=200)laid=gridAt('reported',t);near(laid.east,40,.5);near(laid.north,50,.5);near(laid.opacity,1);
for(let t=9000;t<10000;t+=200)laid=gridAt(null,t);assert.equal(laid.opacity||0,0);
// Badge: floats above a visible target, waits inside the frame otherwise, and the arrow points at the target.
const caption={},arrow={style:{}},label={style:{},children:[caption,{firstElementChild:arrow}]};Object.assign(c,{document:{getElementById:()=>label},gyroGl:{canvas:{clientWidth:1440,clientHeight:900}}});
const badge=(x,y)=>{run('gyroLandingState.estimate={etaSec:114};syncGyroLandingLabel({radiusM:741,opacity:1},[x,y,0,1])',{x,y});const [left,top]=label.style.transform.match(/-?[\d.]+/g).map(Number);return {left,top,turn:parseFloat(arrow.style.transform.slice(7))};};
let at=badge(0,0);assert.equal(caption.textContent,'예상 착지 1:54 · 반경 약 740 m');near(at.left,720);near(at.top,414);near(at.turn,0);
at=badge(0,-3);assert.ok(at.top<=760);near(at.turn,0);near(Math.abs(badge(0,3).turn),180);at=badge(-3,0);assert.ok(at.left>=90&&at.turn>80&&at.turn<100,'left target turns a down arrow clockwise');assert.ok(badge(3,0).turn<-80);assert.ok(badge(3,-3).top<700,'clear of the flight map');
// Ground camera: beside the estimate for the last 150 m, never overhead, no jumps, and the user's own view wins.
{
  const toRad=Math.PI/180,units=4.2,camera=c.gyroCameraState={yawDeg:42,pitchDeg:28,manualZoomUntilMs:0};
  Object.assign(c,{syncGyroSceneControls(){},requestGyroSceneRender(){},rebaseGyroSceneOrbit(){},showGyroSceneNote(){},veil:0,syncGyroGroundVeil(level){c.veil=level;}});
  const frame=(at,landing,now,heightAt=()=>0)=>{
    c.landing=landing;run('Object.assign(gyroLandingState,landing)');
    run('stepGyroAutoView(vehicle.altM,vehicle.altM-heightAt(0,0),null,now)',{vehicle:at,heightAt,now});
    const stand=run('stepGyroGroundView(vehicle,[1,0],heightAt,gyroSceneView.mode==="vehicle",now)',{vehicle:at,heightAt,now});
    const look={x:-at.east/units,y:at.altM/units,z:at.north/units};
    return {stand,veil:c.veil,shot:stand&&run('getGyroGroundCamera(stand,look,4.2,3,true,1.6,.1,2000)',{stand,look})};
  };
  let clock=1e6;
  const descend=(estimate,vehicle,{act,heightAt}={})=>{
    run('leaveGyroGroundView();Object.assign(gyroGroundView,{shown:"",veil:0});gyroSceneView.mode="vehicle";resetGyroAutoView();gyroAutoView.on=true');const shots=[];
    for(let alt=190,step=0;alt>=2;alt-=5.5/30,clock+=1000/30,step++){
      act?.(alt);shots.push({alt,at:vehicle(alt),...frame({...vehicle(alt),altM:alt},{estimate:{},touchdown:false,...estimate},clock,heightAt)});
    }
    return shots;
  };
  const drift=alt=>({east:90-alt*.6,north:80-alt*.5}),here={east:90,north:80},shots=descend(here,drift);
  const starts=list=>list.find(s=>s.stand)?.alt,cuts=shots.filter((s,i)=>i&&!!s.stand!==!!shots[i-1].stand);
  assert.ok(starts(shots)<=150&&starts(shots)>146.5,'only the last 150 m');
  assert.equal(cuts.length,1);assert.equal(cuts[0].veil,1,'the camera changes place only while the picture is covered');
  assert.ok(shots.filter(s=>s.alt>150||s.alt<144).every(s=>s.veil===0),'the fade is short and always ends');
  for(let i=1;i<shots.length;i++){
    const a=shots[i-1],b=shots[i];assert.ok(Math.abs(a.veil-b.veil)<.13,'a gradual fade');
    if(!a.shot||!b.shot)continue;
    assert.ok(length(a.shot.eye,b.shot.eye)*units<1.5,'the camera stands still on the ground');
    assert.ok(Math.abs(a.shot.fovDeg-b.shot.fovDeg)<1,'the lens never jumps');
    assert.ok([...b.shot.eye,...b.shot.view].every(Number.isFinite));
  }
  const last=shots.at(-1),late=shots.filter(s=>s.stand),apart=s=>Math.hypot(s.stand.east-s.at.east,s.stand.north-s.at.north);
  assert.ok(late.length>200);for(const s of late){near(s.shot.eye[1]*units,2,1e-6);assert.ok(apart(s)>=9.99,'never straight overhead');}
  near(Math.hypot(last.stand.east-90,last.stand.north-80),18,.1);assert.ok(late[0].shot.fovDeg<30&&last.shot.fovDeg>late[0].shot.fovDeg,'a longer lens from farther away');
  assert.ok(apart(descend({east:3000,north:-2000},drift).at(-1))<25,'a relative path keeps its own ground');
  const raised=starts(descend(here,drift,{heightAt:()=>20}));assert.ok(raised<=170&&raised>166.5,'height is measured above the terrain');
  assert.ok(apart(descend({estimate:null,east:NaN,north:NaN},drift).at(-1))<25,'without an estimate it stands below the vehicle');
  let left=false;assert.equal(descend(here,drift,{act:alt=>{if(alt<60&&!left){left=true;run('setGyroSceneFocus("vehicle")');}}}).at(-1).stand,null,'choosing the vehicle stops the automatic views');
  assert.equal(descend(here,drift,{act:alt=>{if(alt===190)run('setGyroSceneFocus("flight")');}}).some(s=>s.stand),false,'a chosen path view is left alone');
  // Dragging walks around the spot at the same distance; vertical dragging lifts the eye.
  let dragged=false;const walked=descend(here,drift,{act:alt=>{if(alt<20&&!dragged){dragged=true;run('moveGyroGroundView(-346,-100)');}}}).at(-1);
  near(Math.hypot(walked.stand.east-90,walked.stand.north-80),18,.2);assert.ok(Math.hypot(walked.stand.east-last.stand.east,walked.stand.north-last.stand.north)>24);assert.ok(walked.stand.heightM>4);
  // Chosen by hand it works at any height: at the pad without an estimate, never near the zenith, through a new flight.
  run('gyroSceneView.mode="vehicle";resetGyroAutoView();setGyroSceneFocus("ground")');assert.equal(run('getGyroSceneFocus()'),'ground');
  let high=null;for(let alt=2;alt<3000;alt+=8,clock+=1000/30){high=frame({east:alt*.02,north:0,altM:alt},{estimate:null,east:NaN,touchdown:false},clock);
    if(!high.stand)continue;const away=Math.hypot(high.stand.east-alt*.02,high.stand.north);assert.ok(away>=alt*.12-1e-6);assert.ok(high.shot.view.every(Number.isFinite));}
  near(high.shot.fovDeg,2*Math.atan(12.6*1.5*1.5/2/Math.hypot(high.stand.east-2994*.02,high.stand.north,2992))/toRad,.02);assert.ok(high.shot.fovDeg<1,'the lens reaches the vehicle at apogee');
  run('resetGyroAutoView()');assert.equal(run('gyroGroundView.wanted'),'ground');assert.equal(run('gyroAutoView.on'),false);
  // Changing one's mind while the picture fades out just fades back.
  const settle=n=>{let r;for(let i=0;i<n;i++,clock+=1000/30)r=frame({east:0,north:0,altM:500},{estimate:null,east:NaN,touchdown:false},clock);return r;};
  run('setGyroSceneFocus("vehicle")');assert.ok(settle(5).stand,'the ground stays on screen until it is covered');run('setGyroSceneFocus("ground")');
  assert.ok(settle(30).stand);assert.equal(c.veil,0);run('setGyroSceneFocus("flight")');assert.equal(settle(40).stand,null);assert.equal(c.veil,0);run('setGyroSceneFocus("ground")');settle(40);
  run('resetGyroAutoView()');const order=[];for(let i=0;i<7;i++){order.push(run('(gyroAutoView.on?"auto ":"")+getGyroSceneFocus()'));run('cycleGyroSceneFocus()');}
  assert.deepEqual(order,['ground','up','down','auto vehicle','flight','vehicle','ground'],'Space goes through every view and back to automatic');
  run('leaveGyroGroundView();gyroSceneView.mode="free";cycleGyroSceneFocus()');assert.equal(run('gyroAutoView.on'),true,'from a frozen view Space returns to automatic');
  run('gyroAutoView.phase="climb";setGyroSceneFocus("auto");cycleGyroSceneFocus()');assert.equal(run('getGyroSceneFocus()'),'vehicle','the first press always changes the picture');
}
// Automatic views over a whole flight: ground, path above 300 m, vehicle 5 s before apogee, path 5 s after ejection, vehicle 5 s before the main, ground at 150 m.
{
  const fly=({apogeeV=240,burn=4,noise=0,recover=true}={})=>{
    run('leaveGyroGroundView();gyroSceneView.mode="vehicle";resetGyroAutoView();gyroAutoView.on=true');
    const log=[],dt=1/30;let alt=0,v=0,apogeeAt=null,mainAt=null,last='';
    for(let i=0,now=5e6;i<30*400;i++,now+=1000/30){
      const t=i*dt-2;
      if(t>=0){
        if(t<burn)v+=apogeeV/burn*dt;else if(apogeeAt===null)v-=9.81*dt;
        if(v<=0&&t>burn&&apogeeAt===null)apogeeAt=t;
        if(apogeeAt!==null){if(mainAt===null&&alt<=457.2)mainAt=t;const target=t<apogeeAt+1?-20:mainAt!==null?-6.1:-24.8;v+=(target-v)*Math.min(1,dt*2);}
        alt=Math.max(0,alt+v*dt);
      }
      const since=at=>at===null||t<at?-1:t-at,deployed=recover&&apogeeAt!==null?since(apogeeAt+1):-1;
      const times=deployed>=0?{deployed,main:since(mainAt),landed:-1}:null,shown=alt+Math.sin(i*2.3)*noise;
      run('stepGyroAutoView(shown,shown,times,now)',{shown,times,now});
      const phase=run('gyroAutoView.phase');if(phase!==last)log.push({phase:last=phase,focus:run('getGyroSceneFocus()'),alt,t,apogee:()=>apogeeAt,main:()=>mainAt});
      if(alt<=0&&apogeeAt!==null&&t>apogeeAt+5)break;
    }
    return log;
  };
  for(const noise of [0,.15]){
    const log=fly({noise}),[pad,boost,climb,apogee,drogue,main,landing]=log;
    assert.deepEqual(log.map(l=>l.phase+' '+l.focus),['pad vehicle','boost ground','climb flight','apogee vehicle','drogue flight','main vehicle','landing ground']);
    assert.ok(boost.t<1.2&&climb.alt>=299&&climb.alt<326);near(apogee.apogee()-apogee.t,5,.8);near(drogue.t-drogue.apogee()-1,5,.15);near(main.main()-main.t,5,.6);near(landing.alt,150,3);
  }
  assert.deepEqual(fly({recover:false}).map(l=>l.phase),['pad','boost','climb','apogee','main','landing'],'without an ejection signal the vehicle stays in view');
  assert.deepEqual(fly({apogeeV:40,burn:1.5}).map(l=>l.phase),['pad','boost','landing'],'a low flight stays with the ground');
  run('resetGyroAutoView()');for(let i=0;i<900;i++)run('stepGyroAutoView(shown,shown,null,now)',{shown:Math.sin(i*.7)*1.2,now:9e6+i*33});assert.equal(run('gyroAutoView.phase'),'pad','pressure noise on the pad is no launch');
}
// Onboard cameras: beside the airframe, looking along it, and level under a canopy whatever the attitude.
{
  run('Object.assign(gyroGroundView,{look:[0,0],zoom:1})');const units=4.2,center=[1,50,2];
  const view=(direction,quaternion,times=null)=>run('getGyroOnboardCamera(direction,pose,times,4.2,1.6,2000)',{direction,pose:{center,quaternion},times});
  const ahead=v=>v.center.map((n,i)=>(n-v.eye[i])*units);
  for(const q of [[1,0,0,0],[Math.cos(.2),Math.sin(.2),0,0]])for(const [direction,sign]of [['up',1],['down',-1]]){
    const v=view(direction,q),nose=run('quatRotateVector(q,[0,1,0])',{q}),look=ahead(v);
    assert.ok(look.reduce((sum,n,i)=>sum+n*nose[i],0)*sign>.98,direction+' looks along the airframe');assert.ok(Math.abs(v.up.reduce((sum,n,i)=>sum+n*look[i],0))<.2,'the picture cannot flip');assert.ok(length(v.eye,center)*units<1.3);
  }
  const hanging=[Math.cos(1.4),Math.sin(1.4),0,0],times={deployed:60,main:20,landed:-1};
  assert.ok(ahead(view('up',hanging,times))[1]>.98);assert.ok(ahead(view('down',hanging,times))[1]<-.98);
}
console.log('FLASH7 parachute: PASS (lossless split, continuous first and second separation, telemetry attitude, canopy and touchdown, live signal rules, landing marker source, axes and badge)');
