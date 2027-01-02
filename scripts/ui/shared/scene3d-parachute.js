/* Recovery sequence of the single-stage ARAEA-I, as in its PDR (p.128-130). First ejection: the booster parts from
 * the aft end of the avionics bay and the drogue opens between them; the upper airframe turns nose-down beside its
 * harness. Second ejection: the nose with the payload parts from the main bay and the main canopy leaves that gap.
 * From the main hang the nose on its own cord and the bay, below it the spent drogue and the booster.
 * Both joints are tube ends of the 3D file. Everything is metric: length 3,416 mm (p.40), drogue 30 in (p.132),
 * main 96 in (p.133). The cords keep the 10/30/20/10 ft of p.129 in proportion but are drawn at about a third,
 * otherwise the airframe would be too small to read.
 * It visualizes ejection signals (or simulator state). It is not evidence that a real canopy opened. */
const GYRO_RECOVERY=Object.freeze({
  lengthM:3.416, drogueJointFromNoseM:1.993, mainJointFromNoseM:.924, couplerM:.1,
  // Cords from the drogue swivel to the bay and the booster, from the main swivel to the nose and the bay.
  drogueBayCordM:1.05, drogueBoosterCordM:3.15, mainNoseCordM:1.05, mainBayCordM:2.1,
  drogue:Object.freeze({radiusM:.381,lineM:1.2,gores:8,delaySec:.25,inflateSec:.6,packed:.1}),
  main:Object.freeze({radiusM:1.219,lineM:3.5,gores:16,delaySec:.45,inflateSec:1.4,packed:.045}),
  riserM:.42,
  // Side where the parts hang and turn over: across the default camera, so that they stay visible.
  side:Object.freeze([.743,0,-.669]), across:Object.freeze([.669,0,.743]),
  canopyColors:Object.freeze({drogue:[[.72,.36,.26],[.66,.32,.23]],main:[[.93,.92,.89],[.76,.33,.22]]})
});
const gyroRecoveryState={source:"",deployedMs:null,mainMs:null,landedMs:null,channel:0};

function resetGyroRecovery(){Object.assign(gyroRecoveryState,{source:"",deployedMs:null,mainMs:null,landedMs:null,channel:0});}

// What the board reports: bit 3 is a failed first ejection, bit 5 the second ejection and bit 6 its failure
// (as in the flight report and the mission sequence).
function readEjectionReport(data){
  const deployment=Number(data?.deployment_state)||0,flags=Number(data?.deployment_flags)||0;
  return {deployment,primary:deployment>=2 && !(flags&(1<<3)),secondary:(deployment>=3 || !!(flags&(1<<5))) && !(flags&(1<<6))};
}

// Over the radio the vehicle reports its ejections in its own part of the frame, which the frame of the ground board carries.
function getEjectionTelemetry(data){
  return (stageTelemetryModeActive && stageTelemetryStore[1].data) || data;
}

// Received telemetry (live or replay). First ejection opens the drogue, a second one the main canopy.
function updateGyroRecoverySignals(data,now=Date.now()){
  const state=gyroRecoveryState;
  if(simEnabled && !isReplayDataSourceActive && !isReplayScreenActive) return;
  if(state.source!=="signal"){resetGyroRecovery();state.source="signal";}
  const report=readEjectionReport(data),{deployment}=report,phase=Number(data?.flight_phase_code)||0;
  const primary=report.primary || parachuteDeployLatched || missionAlarmSignalsPrimaryDeployment(data);
  const secondary=report.secondary || missionAlarmSignalsSecondaryDeployment(data) ||
    (parachuteDeployLatched && state.channel>0 && parachuteDeployChannel!==state.channel);
  if(deployment===0 && phase===0 && !primary && !secondary){
    // Boards that report only a relay pulse keep phase 0, so the pulse stays latched until the next countdown.
    if(state.deployedMs!=null && (!state.channel || Number(data?.st)===1)){resetGyroRecovery();state.source="signal";}
    return;
  }
  if((primary || secondary) && state.deployedMs==null){state.deployedMs=now;state.channel=parachuteDeployLatched?parachuteDeployChannel:0;}
  if(secondary && state.mainMs==null) state.mainMs=now;
  if(phase===4 && state.deployedMs!=null){if(state.landedMs==null) state.landedMs=now;}
  else state.landedMs=null;
}
function getGyroRecoveryTimes(now=Date.now()){
  if(gyroRocketMeshKey!=="araea_i" || !gyroGl?.recovery) return null;
  const state=gyroRecoveryState,simulated=simEnabled && !isReplayDataSourceActive && !isReplayScreenActive;
  if(simulated){
    state.source="sim";state.deployedMs=simState.drogueDeployed?simState.drogueDeployedMs:null;
    state.mainMs=simState.mainDeployed?simState.mainDeployedMs:null;state.landedMs=simState.landed?simState.landedMs:null;
  }else if(state.source==="sim") resetGyroRecovery();
  if(state.deployedMs==null) return null;
  const since=stamp=>stamp==null?-1:Math.max(0,(now-stamp)/1000);
  return {simulated,deployed:since(state.deployedMs),main:since(state.mainMs),landed:since(state.landedMs)};
}

function splitGyroMeshAtHeight(mesh,height){
  const parts=[{pos:[],norm:[],col:[]},{pos:[],norm:[],col:[]}];let radius=0;
  const read=index=>({p:Array.from(mesh.pos.slice(index*3,index*3+3)),n:Array.from(mesh.norm.slice(index*3,index*3+3)),c:Array.from(mesh.col.slice(index*4,index*4+4))});
  const mix=(a,b,t)=>a.map((value,i)=>value+(b[i]-value)*t);
  const push=(part,polygon)=>{
    for(let i=1;i+1<polygon.length;i++)for(const vertex of [polygon[0],polygon[i],polygon[i+1]]){part.pos.push(...vertex.p);part.norm.push(...vertex.n);part.col.push(...vertex.c);}
  };
  for(let first=0;first+2<mesh.count;first+=3){
    const triangle=[read(first),read(first+1),read(first+2)],above=triangle.map(vertex=>vertex.p[1]>=height);
    if(above[0]===above[1] && above[1]===above[2]){push(parts[above[0]?0:1],triangle);continue;}
    const polygons=[[],[]];
    for(let i=0;i<3;i++){
      const a=triangle[i],b=triangle[(i+1)%3],side=above[i]?0:1;
      polygons[side].push(a);
      if(above[i]===above[(i+1)%3]) continue;
      const t=(height-a.p[1])/(b.p[1]-a.p[1]),cut={p:mix(a.p,b.p,t),n:mix(a.n,b.n,t),c:mix(a.c,b.c,t)};
      radius=Math.max(radius,Math.hypot(cut.p[0],cut.p[2]));polygons[0].push(cut);polygons[1].push(cut);
    }
    push(parts[0],polygons[0]);push(parts[1],polygons[1]);
  }
  for(const part of parts) part.count=part.pos.length/3;
  return {forward:parts[0],aft:parts[1],radius};
}
// Closed coupler end on the aft section and a recessed bulkhead in the forward section.
function appendGyroRecoveryTube(part,radius,from,to,color){
  const segments=40,cap=to>=from?1:-1;
  const add=(points,normals)=>points.forEach((point,i)=>{part.pos.push(...point);part.norm.push(...normals[i]);part.col.push(...color,1);});
  for(let i=0;i<segments;i++){
    const [a,b]=[i,i+1].map(n=>{const angle=n/segments*Math.PI*2;return [Math.cos(angle),Math.sin(angle)];});
    const p=(edge,y)=>[edge[0]*radius,y,edge[1]*radius],na=[a[0],0,a[1]],nb=[b[0],0,b[1]];
    if(from!==to) add([p(a,from),p(a,to),p(b,to),p(a,from),p(b,to),p(b,from)],[na,na,nb,na,nb,nb]);
    add([[0,to,0],p(a,to),p(b,to)],Array(3).fill([0,cap,0]));
  }
  part.count=part.pos.length/3;
}
function applyGyroRecoveryMesh(mesh,key){
  const {gl}=gyroGl,previous=gyroGl.recovery;
  gyroGl.recovery=null;
  if(previous) for(const buffers of Object.values(previous)) for(const name of ["posBuf","normBuf","colBuf"]) gl.deleteBuffer(buffers[name]);
  if(key!=="araea_i") return;
  const scale=GYRO_ROCKET_TARGET_LENGTH/GYRO_RECOVERY.lengthM,joint=getGyroDrogueJointM()*scale,mainJoint=getGyroMainJointM()*scale;
  const {forward,aft:lower,radius:mainRadius}=splitGyroMeshAtHeight(mesh,mainJoint),{forward:middle,aft,radius}=splitGyroMeshAtHeight(lower,joint);
  if(!forward.count || !middle.count || !aft.count || !radius || !mainRadius) return;
  const coupler=GYRO_RECOVERY.couplerM*scale,recess=.004*scale,tube=[.12,.125,.135],bulkhead=[.05,.052,.056];
  // The coupler of the avionics bay reaches into the booster, that of the nose (payload) into the main bay.
  // The tubes they leave show an open, recessed end.
  appendGyroRecoveryTube(middle,radius*.965,joint,joint-coupler,tube);
  appendGyroRecoveryTube(forward,mainRadius*.965,mainJoint,mainJoint-coupler,tube);
  appendGyroRecoveryTube(aft,radius*.985,joint-recess,joint-recess,bulkhead);
  appendGyroRecoveryTube(middle,mainRadius*.985,mainJoint-recess,mainJoint-recess,bulkhead);
  const upload=part=>({count:part.count,posBuf:createGyroArrayBuffer(gl,new Float32Array(part.pos),gl.STATIC_DRAW),
    normBuf:createGyroArrayBuffer(gl,new Float32Array(part.norm),gl.STATIC_DRAW),colBuf:createGyroArrayBuffer(gl,new Float32Array(part.col),gl.STATIC_DRAW)});
  gyroGl.recovery={forward:upload(forward),middle:upload(middle),aft:upload(aft),fabric:{posBuf:gl.createBuffer(),normBuf:gl.createBuffer(),colBuf:gl.createBuffer()}};
}

// Heights above the middle of the vehicle.
function getGyroDrogueJointM(){return GYRO_RECOVERY.lengthM/2-GYRO_RECOVERY.drogueJointFromNoseM;}
function getGyroMainJointM(){return GYRO_RECOVERY.lengthM/2-GYRO_RECOVERY.mainJointFromNoseM;}
function quatBetweenGyroVectors(from,to){
  const dot=from[0]*to[0]+from[1]*to[1]+from[2]*to[2];
  if(dot<-.99999) return quatFromAxisAngle(vec3Normalize(vec3Cross(from,Math.abs(from[0])<.9?[1,0,0]:[0,0,1])),Math.PI);
  return quatNormalize([1+dot,...vec3Cross(from,to)]);
}
function getGyroCanopyInflation(seconds,spec){
  const time=(seconds-spec.delaySec)/spec.inflateSec;
  return time<=0 ? 0 : (1-Math.exp(-3.6*time*Math.min(1,time+.25))*Math.cos(4.6*time));
}
/* Pure pose in meters. center/quaternion are the displayed vehicle pose. The booster hangs at center. The simulator's
 * attitude is that of the booster. A real attitude is measured in the avionics bay, which hangs nose-down under the
 * drogue: that section keeps it exactly and the booster hangs level. */
function getGyroRecoveryPose(times,center,quaternion){
  const add=(point,vector,amount=1)=>point.map((value,i)=>value+vector[i]*amount),mix=(a,b,t)=>a.map((value,i)=>value+(b[i]-value)*t);
  const R=GYRO_RECOVERY,{side,across}=R,joint=getGyroDrogueJointM(),mainJoint=getGyroMainJointM(),half=R.lengthM/2,noseHalf=(half-mainJoint)/2,bayHalf=(mainJoint-joint)/2;
  const t=times.deployed,m=times.main,l=times.landed,down=l>=0,measured=!times.simulated,away=side.map(value=>-value);
  const rest=down?Math.exp(-l*1.6):1,hang=smoothGyroStep(.2,1.9,t),pushed=1.5*(1-Math.exp(-3.2*t));
  const up=vec3Normalize([.045*Math.sin(t*1.15)*rest,1,.04*Math.cos(t*.87)*rest]),axisOf=q=>quatRotateVector(q,[0,1,0]);
  const level=measured?quatBetweenGyroVectors([0,1,0],up):quatMul(quatBetweenGyroVectors(axisOf(quaternion),up),quaternion);
  const pointOn=(section,height)=>add(section.center,axisOf(section.quaternion),height);
  const aft={center:center.slice(),quaternion:measured?quatSlerpShortest(quaternion,level,hang):quaternion},boosterAxis=axisOf(aft.quaternion),boosterTop=pointOn(aft,joint);
  // Angles from straight up through `side`: PI hangs straight down.
  const flip=vec3Normalize(vec3Cross(up,side)),turned=angle=>quatFromAxisAngle(flip,angle),toward=angle=>quatRotateVector(turned(angle),up);
  const after=(from,to)=>m>=0?1-smoothGyroStep(from,to,m):1,cordHung=Math.PI-.41,noseDown=Math.PI-.13;
  // First ejection: pushed apart along the airframe, then the upper airframe turns nose-down beside the swivel.
  // Second ejection: the main pulls the bay up by its open forward end, link after link, until all hang in line.
  let ring=add(add(boosterTop,boosterAxis,pushed*(1-hang)),up,R.drogueBoosterCordM*hang);
  const bayAft=add(mix(add(boosterTop,boosterAxis,pushed),add(ring,toward(cordHung*after(.2,2.3)),R.drogueBayCordM),hang),side,.35*Math.sin(Math.PI*hang));
  const settled=quatSlerpShortest(quaternion,level,hang),hungQuat=quatNormalize(quatMul(turned(noseDown*hang),settled));
  const bayQuat=quatNormalize(quatMul(turned(noseDown*hang*after(.1,2.1)),settled));
  const bayAt=(middle,q)=>({quaternion:q,center:add(middle,axisOf(q),-(joint+mainJoint)/2)});
  let middle=bayAt(add(bayAft,axisOf(bayQuat),bayHalf),measured?quaternion:bayQuat);
  const attachedNose=()=>({quaternion:middle.quaternion,center:pointOn(middle,(mainJoint+half)/2)});
  let forward=attachedNose(),mainRing=null;
  const gap=pointOn(middle,mainJoint);
  if(m>=0){
    mainRing=add(gap,toward(noseDown*hang*after(.05,1.8)),R.mainBayCordM*(1-Math.exp(-2.4*m)));
    const noseQuat=measured?quatSlerpShortest(quaternion,hungQuat,smoothGyroStep(0,.8,m)):hungQuat;
    forward={quaternion:noseQuat,center:add(add(mainRing,toward(cordHung),R.mainNoseCordM*smoothGyroStep(0,1.2,m)),axisOf(noseQuat),noseHalf)};
  }
  const clearance=center[1]-half,ground=[center[0],Math.max(0,clearance),center[2]];
  if(down){
    // The booster touches first and tips over. The rest comes down after it and is laid out beside it.
    const floor=ground[1],base=add(center,boosterAxis,-half),at=(a,c,height)=>add(add([base[0],floor+height,base[2]],away,a),across,c);
    const fall=Math.min(1,l/1.5)**2,lay=(q,a,c,amount)=>quatSlerpShortest(q,quatNormalize(quatMul(quatBetweenGyroVectors(axisOf(q),vec3Normalize(add(away.map(value=>value*a),across,c))),q)),amount);
    aft.quaternion=quatNormalize(quatMul(quatFromAxisAngle(vec3Cross([0,1,0],away),fall*(Math.PI/2-.02)),aft.quaternion));
    aft.center=add(base,axisOf(aft.quaternion),half);aft.center[1]+=.13*fall;
    const settle=smoothGyroStep(0,1.6,l),late=smoothGyroStep(.1,2,l),bay=vec3Normalize(add(away.map(value=>value*-.25),across,-1));
    const onFloor=(section,low,high)=>{
      const lift=floor+.075-Math.min(pointOn(section,low)[1],pointOn(section,high)[1]);if(lift>0) section.center[1]+=lift*settle;
    };
    ring=mix(ring,at(2.3,-.5,.04),settle);
    middle=bayAt(mix(pointOn(middle,(joint+mainJoint)/2),add(at(2,-1.2,.075),bay,bayHalf),settle),measured?quaternion:lay(middle.quaternion,-.25,-1,settle));
    onFloor(middle,joint,m>=0?mainJoint:half);
    if(m>=0){
      mainRing=mix(mainRing,at(.9,-3,.04),late);
      forward={quaternion:lay(forward.quaternion,-.6,.8,late),center:mix(forward.center,at(-.17,-1.93,.085),late)};
      onFloor(forward,-noseHalf,noseHalf);
    }else forward=attachedNose();
  }
  const cords=[
    [pointOn(aft,joint),ring,R.drogueBoosterCordM],
    [pointOn(middle,joint-R.couplerM),ring,R.drogueBayCordM-R.couplerM]
  ];
  if(m>=0) cords.push([pointOn(middle,mainJoint),mainRing,R.mainBayCordM],[pointOn(forward,-noseHalf-R.couplerM),mainRing,R.mainNoseCordM-R.couplerM]);
  const canopies=[],collapse=down?smoothGyroStep(.3,3.4,l):0,groundM=down?ground[1]:-Infinity;
  const place=(spec,seconds,{colors,rest:restOffset,anchor=ring,opening=null,direction=up,limp=0})=>{
    const extend=smoothGyroStep(0,.55,seconds-.1),inflation=getGyroCanopyInflation(seconds,spec)*(1-.86*limp);
    const breathing=1+.012*Math.sin(seconds*5.3)*Math.min(1,inflation)*(1-collapse);
    const open=add(anchor,direction,.12+spec.lineM*extend);
    // The main leaves the forward gap and passes beside the bay on its way up.
    const flying=opening?add(mix(opening,open,extend),across,.45*Math.sin(Math.PI*extend)):open;
    const resting=add(add([anchor[0],ground[1]+.03,anchor[2]],away,restOffset[0]),across,restOffset[1]);
    const skirt=mix(flying,resting,collapse),axis=vec3Normalize(mix(direction,[0,1,0],collapse));
    canopies.push({skirt,axis,radiusM:spec.radiusM*(spec.packed+(1-spec.packed)*(inflation+(limp*.6*collapse)))*breathing*(1+.1*collapse),
      heightM:spec.radiusM*(1.05-.35*Math.min(1,inflation)+.35*limp)*Math.max(.08,extend)*(1-.87*collapse),gores:spec.gores,collapse,colors,seconds,inflation:Math.min(1,inflation),groundM,anchor});
  };
  const colors=R.canopyColors;
  if(m>=0){
    place(R.main,m,{colors:colors.main,rest:[-2.1,-1.2],anchor:mainRing,opening:gap});
    // The slow descent leaves the drogue almost no air: it trails limp beside the bay, on the side away from the turn.
    const lean=smoothGyroStep(0,1.2,m)*.8+.05*Math.sin(m*1.7)*Math.min(1,m/2)*rest;
    place(R.drogue,t,{colors:colors.drogue,rest:[.9,.6],direction:add(up.map(value=>value*Math.cos(lean)),away,Math.sin(lean)),limp:.85*smoothGyroStep(.2,1.6,m)});
  }else place(R.drogue,t,{colors:colors.drogue,rest:[.9,.6]});
  return {aft,middle,forward,ring,mainRing,cords,canopies,groundM};
}

// Gored dome with a crown vent. Every gore billows between its seams and the free skirt edge flutters.
// After touchdown the fabric lies flat with a few soft folds.
const GYRO_CANOPY_MESH=Object.freeze({perGore:6,rings:12,ventPolar:.13,skirtPolar:Math.PI/2+.12});
function buildGyroCanopyGeometry(canopy){
  const {perGore,rings,ventPolar,skirtPolar}=GYRO_CANOPY_MESH,steps=canopy.gores*perGore,{axis,skirt,radiusM,heightM,collapse,seconds,inflation}=canopy;
  const points=[],out={pos:[],norm:[],col:[],count:0},live=1-collapse;
  const right=vec3Normalize(vec3Cross(axis,[0,0,1])),forward=vec3Cross(right,axis);
  for(let ring=0;ring<=rings;ring++)for(let i=0;i<steps;i++){
    const edge=ring/rings,polar=ventPolar+(skirtPolar-ventPolar)*edge,angle=i/steps*Math.PI*2,gore=Math.abs(Math.sin(angle*canopy.gores/2))**.8,index=Math.floor(i/perGore);
    const fold=1+collapse*(.16*Math.sin(angle*3+1.1)+.09*Math.sin(angle*7));
    const flutter=live*edge**4*gore*.022*Math.sin(seconds*11+index*2.4);
    const radius=radiusM*Math.sin(polar)*(1+(.035+.075*edge)*gore*(1.6-.6*inflation)+flutter)*fold;
    const height=heightM*Math.cos(polar)*(1+collapse*.55*Math.sin(angle*5+edge*4))+live*radiusM*(.05*gore*edge**6-.02*edge**6);
    const x=Math.cos(angle)*radius,z=Math.sin(angle)*radius,point=skirt.map((value,k)=>value+right[k]*x+axis[k]*height+forward[k]*z);
    point[1]=Math.max(point[1],canopy.groundM+.015+.01*edge);points.push(point);
  }
  const at=(ring,i)=>points[Math.max(0,Math.min(rings,ring))*steps+(i+steps)%steps];
  const inside=skirt.map((value,k)=>value-axis[k]*radiusM*.2),normals=points.map((point,index)=>{
    const ring=Math.floor(index/steps),i=index%steps,normal=vec3Normalize(vec3Cross(vec3Sub(at(ring,i+1),at(ring,i-1)),vec3Sub(at(ring+1,i),at(ring-1,i)))),outward=vec3Sub(point,inside);
    return normal[0]*outward[0]+normal[1]*outward[1]+normal[2]*outward[2]<0?normal.map(value=>-value):normal;
  });
  // The inner face sits just below the outer one and is lit through the fabric.
  for(const face of collapse<.5?[1,-1]:[1])for(let ring=0;ring<rings;ring++)for(let i=0;i<steps;i++){
    const color=canopy.colors[Math.floor(i/perGore)%canopy.colors.length],hem=ring===rings-1||ring===0?.86:1,panel=ring%3===2?.955:1;
    for(const [r,n]of [[ring,i],[ring+1,i],[ring+1,i+1],[ring,i],[ring+1,i+1],[ring,i+1]]){
      const index=r*steps+(n%steps),normal=normals[index],crease=.86+.14*Math.min(1,Math.min(n%perGore,perGore-n%perGore)/1.5),shade=hem*panel*crease*(face>0?1:.66);
      out.pos.push(...points[index].map((value,k)=>value-(face>0?0:normal[k]*.012)));out.norm.push(...normal.map(value=>value*(face>0?1:.45)));
      out.col.push(color[0]*shade,color[1]*shade,color[2]*shade,1);out.count++;
    }
  }
  const lifted=(ring,i)=>{const index=ring*steps+(i+steps)%steps;return points[index].map((value,k)=>value+normals[index][k]*.008);};
  out.rim=Array.from({length:canopy.gores},(_,gore)=>points[rings*steps+gore*perGore]);
  out.seams=Array.from({length:canopy.gores},(_,gore)=>Array.from({length:rings+1},(_,ring)=>lifted(ring,gore*perGore)));
  out.hem=Array.from({length:steps+1},(_,i)=>lifted(rings,i));
  out.vent=Array.from({length:canopy.gores/2},(_,gore)=>[lifted(0,gore*perGore),lifted(0,gore*perGore+steps/2)]);
  return out;
}
/* Rigging in meters: [points, radius, color]. Lines leave the skirt at every seam, gather on four
 * connector links and continue as heavier risers. Air drag bows the loaded lines slightly outward. */
function buildGyroCanopyRigging(canopy,mesh){
  const {anchor,gores,groundM,collapse,seconds,inflation}=canopy,lift=point=>[point[0],Math.max(point[1],groundM+.02),point[2]];
  const mix=(a,b,t)=>a.map((value,i)=>value+(b[i]-value)*t),strokes=[],line=[.95,.94,.90,.95],tape=[.62,.58,.53,.75];
  const groups=gores>=12?4:1,perGroup=gores/groups,center=canopy.skirt;
  for(let group=0;group<groups;group++){
    const members=mesh.rim.slice(group*perGroup,(group+1)*perGroup);
    const middle=members.reduce((sum,point)=>sum.map((value,i)=>value+point[i]/perGroup),[0,0,0]);
    const reach=vec3Length(vec3Sub(middle,anchor)),link=groups===1?anchor:mix(anchor,middle,Math.min(.5,GYRO_RECOVERY.riserM/Math.max(.01,reach)));
    if(groups>1) strokes.push([[lift(anchor),lift(link)],.011,[.80,.77,.68,1]]);
    members.forEach((point,member)=>{
      const outward=vec3Sub(point,center),length=vec3Length(vec3Sub(point,link)),index=group*perGroup+member;
      const bow=(1-collapse)*(.012+.004*Math.sin(seconds*7.5+index*1.9))*length/Math.max(.01,vec3Length(outward));
      const slack=(1-inflation)*(1-collapse)*.05*Math.sin(seconds*13+index*2.3);
      strokes.push([Array.from({length:9},(_,i)=>{
        const t=i/8,arc=4*t*(1-t);return lift(mix(link,point,t).map((value,k)=>value+outward[k]*(bow+slack)*arc));
      }),.0032,line]);
    });
  }
  for(const seam of mesh.seams) strokes.push([seam,.0065,tape]);
  for(const vent of mesh.vent) strokes.push([vent,.004,line]);
  strokes.push([mesh.hem,.009,tape]);
  return strokes;
}
// A slack cord hangs in a shallow arc and becomes straight under load.
function buildGyroCordPoints(from,to,lengthM,groundM=-Infinity){
  const slack=Math.sqrt(Math.max(0,lengthM**2-vec3Length(vec3Sub(to,from))**2))*.3;
  return Array.from({length:13},(_,i)=>{
    const t=i/12,sag=slack*4*t*(1-t);
    return from.map((value,k)=>value+(to[k]-value)*t+GYRO_RECOVERY.across[k]*sag*.55-(k===1?sag*.5:0)).map((value,k)=>k===1?Math.max(value,groundM+.02):value);
  });
}

function getGyroRecoveryFraming(times){
  const opened=smoothGyroStep(0,2,times.deployed),main=times.main>=0?smoothGyroStep(0,2.2,times.main):0,landed=times.landed>=0?smoothGyroStep(.6,3.6,times.landed):0,mix=(a,b,t)=>a+(b-a)*t;
  // Everything hangs above the booster. On the ground the parts lie on one side of it.
  const {side,across}=GYRO_RECOVERY,slide=landed*-.8,turn=landed*(times.main>=0?-2.2:-1);
  return {extentM:mix(mix(GYRO_RECOVERY.lengthM,mix(6.5,13.6,main),opened),times.main>=0?10:8.5,landed),
    offsetM:[slide*side[0]+turn*across[0],mix(mix(1.45,4.9,main)*opened,-1.1,landed),slide*side[2]+turn*across[2]]};
}
// Vehicle pose to draw this frame, or null while the airframe is in one piece.
function getGyroRecoveryFrame(position,quaternion,metersPerUnit,now=Date.now()){
  const times=getGyroRecoveryTimes(now);
  if(!times) return null;
  const units=getGyroSceneMetersPerUnit(metersPerUnit);
  // Opening and landing motion continues between telemetry packets.
  if(Math.min(...[times.deployed,times.main,times.landed].filter(value=>value>=0))<6) gyroSceneMotionUntil=Math.max(gyroSceneMotionUntil,now+150);
  return {units,framing:getGyroRecoveryFraming(times),pose:getGyroRecoveryPose(times,[position.x*units,position.y*units,position.z*units],quaternion)};
}
// The forward mesh keeps the full vehicle origin; its own middle is the pose reference.
function getGyroRecoveryForwardOrigin(pose){
  const middle=(getGyroMainJointM()+GYRO_RECOVERY.lengthM/2)/2,axis=quatRotateVector(pose.forward.quaternion,[0,1,0]);
  return {quaternion:pose.forward.quaternion,center:pose.forward.center.map((value,i)=>value-axis[i]*middle)};
}
function getGyroRecoverySectionModel(section,frame,scale){
  const [x,y,z]=section.center.map(value=>value/frame.units);
  return mat4Mul(mat4Translate(x,y,z),mat4Mul(quatToMat4(section.quaternion),mat4Scale(scale,scale,scale)));
}
function drawGyroRecovery(frame,scale,view,viewProj,eye,style){
  const {gl,recovery}=gyroGl,{pose,units}=frame;
  drawSolidBatch(recovery.aft.posBuf,recovery.aft.normBuf,recovery.aft.colBuf,recovery.aft.count,getGyroRecoverySectionModel(pose.aft,frame,scale),view,style);
  drawSolidBatch(recovery.middle.posBuf,recovery.middle.normBuf,recovery.middle.colBuf,recovery.middle.count,getGyroRecoverySectionModel(pose.middle,frame,scale),view,style);
  drawSolidBatch(recovery.forward.posBuf,recovery.forward.normBuf,recovery.forward.colBuf,recovery.forward.count,getGyroRecoverySectionModel(getGyroRecoveryForwardOrigin(pose),frame,scale),view,style);
  const metric=mat4Scale(1/units,1/units,1/units),fabric=recovery.fabric,strokes=[];
  for(const canopy of pose.canopies){
    const mesh=buildGyroCanopyGeometry(canopy);
    for(const [buffer,values]of [[fabric.posBuf,mesh.pos],[fabric.normBuf,mesh.norm],[fabric.colBuf,mesh.col]]){gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(values),gl.DYNAMIC_DRAW);}
    drawSolidBatch(fabric.posBuf,fabric.normBuf,fabric.colBuf,mesh.count,metric,view,{...style,materialDetail:0,colorLift:0,sheen:.04,ambient:.58});
    strokes.push(...buildGyroCanopyRigging(canopy,mesh));
  }
  for(const [from,to,length]of pose.cords) strokes.push([buildGyroCordPoints(from,to,length,pose.groundM),.013,[.88,.76,.45,1]]);
  const pixel=getGyroPixelWidth(view,1),place=([x,y,z])=>({x:x/units,y:y/units,z:z/units});
  gl.depthMask(false);
  drawGyroColorGeometry(mergeGyroStrips(strokes.map(([points,radiusM,color])=>{
    // Round shading needs a few pixels. Thinner lines stay one smooth tone, otherwise they break into dots.
    const placed=points.map(place),shaded=radiusM/units>pixel(placed[0])*2.2;
    return buildGyroTrailGeometry(placed,eye,point=>Math.max(pixel(point)*.72,radiusM/units),()=>color,shaded?GYRO_CORD_PROFILE:GYRO_STROKE_PROFILE);
  })),gl.TRIANGLE_STRIP,viewProj);
  // Swivels under the drogue and the main.
  for(const swivel of [pose.ring,pose.mainRing]) if(swivel) drawGyroColorGeometry(buildGyroDotGeometry(place(swivel),view,.035/units,[.66,.68,.70]),gl.TRIANGLES,viewProj);
  gl.depthMask(true);
}
function syncGyroRecoveryNote(visible){
  const note=document.getElementById("gyroRecoveryNote");
  if(note) note.hidden=!visible || gyroRecoveryState.source!=="signal";
}
