/* Recovery sequence of the single-stage ARAEA-I. First ejection: the nose section parts from the avionics
 * bay and the drogue opens. Second ejection: the booster parts from the lower end of that bay and the main
 * canopy leaves the new gap. The main is rigged to the top of the booster, not to the drogue: once it carries
 * the load, the bay, nose and spent drogue tip over and hang below. Both joints are tube ends. Everything is metric;
 * length and canopies are those of the PDR: 3,416 mm (p.40), drogue 30 in (p.132), main 96 in (p.133).
 * It visualizes ejection signals (or simulator state). It is not evidence that a real canopy opened. */
const GYRO_RECOVERY=Object.freeze({
  lengthM:3.416, jointFromNoseM:1.687, mainJointFromNoseM:1.993, couplerM:.1, cordM:2.6, mainCordM:1.7, mainRingM:.35, noseDropM:.6, noseOffsetM:.42,
  drogue:Object.freeze({radiusM:.381,lineM:1.2,gores:8,delaySec:.25,inflateSec:.6,packed:.1}),
  main:Object.freeze({radiusM:1.219,lineM:3.5,gores:16,delaySec:.45,inflateSec:1.4,packed:.045}),
  riserM:.42,
  // Side of the airframe where the nose hangs: across the default camera, so both halves stay visible.
  side:Object.freeze([.743,0,-.669]), across:Object.freeze([.669,0,.743]),
  canopyColors:Object.freeze({drogue:[[.72,.36,.26],[.66,.32,.23]],main:[[.93,.92,.89],[.76,.33,.22]]})
});
const gyroRecoveryState={source:"",deployedMs:null,mainMs:null,landedMs:null,channel:0};

function resetGyroRecovery(){Object.assign(gyroRecoveryState,{source:"",deployedMs:null,mainMs:null,landedMs:null,channel:0});}

// Received telemetry (live or replay). First ejection opens the drogue, a second one the main canopy.
function updateGyroRecoverySignals(data,now=Date.now()){
  const state=gyroRecoveryState;
  if(simEnabled && !isReplayDataSourceActive && !isReplayScreenActive) return;
  if(state.source!=="signal"){resetGyroRecovery();state.source="signal";}
  const deployment=Number(data?.deployment_state)||0,flags=Number(data?.deployment_flags)||0,phase=Number(data?.flight_phase_code)||0;
  const primary=(deployment>=2 && !(flags&(1<<3))) || parachuteDeployLatched || missionAlarmSignalsPrimaryDeployment(data);
  const secondary=(deployment>=3 && !(flags&(1<<5))) || missionAlarmSignalsSecondaryDeployment(data) ||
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
  const scale=GYRO_ROCKET_TARGET_LENGTH/GYRO_RECOVERY.lengthM,joint=getGyroRecoveryJointM()*scale,mainJoint=getGyroMainJointM()*scale;
  const {forward,aft:lower,radius}=splitGyroMeshAtHeight(mesh,joint),{forward:middle,aft,radius:mainRadius}=splitGyroMeshAtHeight(lower,mainJoint);
  if(!forward.count || !middle.count || !aft.count || !radius || !mainRadius) return;
  const coupler=GYRO_RECOVERY.couplerM*scale,recess=.004*scale,tube=[.12,.125,.135],bulkhead=[.05,.052,.056];
  // The avionics bay keeps both coupler ends; the sections that leave it show an open, recessed tube.
  appendGyroRecoveryTube(middle,radius*.965,joint,joint+coupler,tube);
  appendGyroRecoveryTube(middle,mainRadius*.965,mainJoint,mainJoint-coupler,tube);
  appendGyroRecoveryTube(forward,radius*.985,joint+recess,joint+recess,bulkhead);
  appendGyroRecoveryTube(aft,mainRadius*.985,mainJoint-recess,mainJoint-recess,bulkhead);
  const upload=part=>({count:part.count,posBuf:createGyroArrayBuffer(gl,new Float32Array(part.pos),gl.STATIC_DRAW),
    normBuf:createGyroArrayBuffer(gl,new Float32Array(part.norm),gl.STATIC_DRAW),colBuf:createGyroArrayBuffer(gl,new Float32Array(part.col),gl.STATIC_DRAW)});
  gyroGl.recovery={forward:upload(forward),middle:upload(middle),aft:upload(aft),fabric:{posBuf:gl.createBuffer(),normBuf:gl.createBuffer(),colBuf:gl.createBuffer()}};
}

function getGyroRecoveryJointM(){return GYRO_RECOVERY.lengthM/2-GYRO_RECOVERY.jointFromNoseM;}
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
/* Pure pose in meters. center/quaternion are the displayed vehicle pose; in flight the booster keeps
 * exactly that attitude. Only the simulator may lay it down after touchdown, telemetry is never overridden. */
function getGyroRecoveryPose(times,center,quaternion){
  const add=(point,vector,amount=1)=>point.map((value,i)=>value+vector[i]*amount),mix=(a,b,t)=>a.map((value,i)=>value+(b[i]-value)*t);
  const R=GYRO_RECOVERY,{side,across}=R,joint=getGyroRecoveryJointM(),mainJoint=getGyroMainJointM(),half=R.lengthM/2,t=times.deployed,m=times.main,l=times.landed,down=l>=0;
  const rest=down?Math.exp(-l*1.6):1,hang=smoothGyroStep(.2,1.9,t);
  const up=vec3Normalize([.045*Math.sin(t*1.15)*rest,1,.04*Math.cos(t*.87)*rest]),axisOf=q=>quatRotateVector(q,[0,1,0]);
  let aft={center:center.slice(),quaternion};
  const flightAxis=axisOf(quaternion),flightTop=add(center,flightAxis,joint);
  const level=quatMul(quatBetweenGyroVectors(flightAxis,up),quaternion);
  // Second ejection: the bay is pushed off the booster.
  const steady=m>=0?smoothGyroStep(.1,1.5,m):0,rise=m>=0?(R.mainCordM-R.mainRingM)*(1-Math.exp(-3.4*m)):0;
  // The main takes the load at the booster, so everything above it tips over like a chain, link after link.
  const away=side.map(value=>-value),tipAxis=vec3Normalize(vec3Cross(up,away));
  const tip=(from,to,angle)=>quatFromAxisAngle(tipAxis,m>=0?smoothGyroStep(from,to,m)*angle:0);
  const cordTip=tip(.05,2.3,Math.PI-.24),bayTip=tip(.15,2.5,Math.PI-.1),harnessTip=tip(.2,2.9,Math.PI-.04);
  const boosterTop=add(center,flightAxis,mainJoint);
  let mainRing=add(boosterTop,vec3Normalize(mix(flightAxis,up,steady)),m>=0?R.mainRingM*smoothGyroStep(0,.5,m):0);
  const sectionAt=(bottom,q)=>({quaternion:q,center:add(bottom,axisOf(q),-mainJoint)}),pointOn=(section,height)=>add(section.center,axisOf(section.quaternion),height);
  let middle=sectionAt(add(mainRing,quatRotateVector(cordTip,vec3Normalize(mix(flightAxis,up,steady))),rise),quatMul(bayTip,quatSlerpShortest(quaternion,level,steady)));
  const middleTop=pointOn(middle,joint);
  let ring=add(middleTop,quatRotateVector(harnessTip,add(flightAxis.map(value=>value*1.5*(1-Math.exp(-3.2*t))*(1-hang)),up,R.cordM*hang)));
  // Forward section: pushed off along the airframe, then turned nose-down beside the harness.
  const across3=vec3Normalize(vec3Cross(up,side)),turn=Math.PI-.13;
  const hangQuat=quatMul(quatFromAxisAngle(across3,turn),level);
  const forwardMiddle=(joint+half)/2,forwardHalf=(half-joint)/2,pushed=1.5*(1-Math.exp(-3.2*t));
  const inline=add(add(center,flightAxis,forwardMiddle+pushed),vec3Sub(middleTop,flightTop));
  const hanging=add(add(add(ring,up,-R.noseDropM),side,R.noseOffsetM),axisOf(hangQuat),forwardHalf);
  let forward={center:add(mix(inline,hanging,hang),side,.7*Math.sin(Math.PI*hang)),
    quaternion:quatNormalize(quatMul(quatFromAxisAngle(across3,turn*hang),quatSlerpShortest(quaternion,level,hang)))};
  const clearance=center[1]-half,ground=[center[0],Math.max(0,clearance),center[2]];
  if(down && times.simulated){
    const fall=Math.min(1,l/1.5)**2,base=add(center,flightAxis,-half);
    const tipped=quatNormalize(quatMul(quatFromAxisAngle(vec3Cross([0,1,0],away),fall*(Math.PI/2-.02)),quaternion));
    aft={quaternion:tipped,center:add(base,axisOf(tipped),half)};aft.center[1]+=.13*fall;
  }
  // Under the main the hanging parts reach the ground first and are laid down while the booster still descends.
  const early=m>=0?smoothGyroStep(5.6,.4,clearance)*smoothGyroStep(1.5,3,m):0;
  if(down || early>0){
    const floor=down?ground[1]:0,settle=Math.max(early,down?smoothGyroStep(0,1.3,l):0),drop=Math.max(early,down?smoothGyroStep(.2,1.5,l):0);
    if(m>=0){
      const end=down && !times.simulated?ground:pointOn(aft,mainJoint),bed=[end[0],floor+.075,end[2]],lyingBay=quatNormalize(quatMul(quatBetweenGyroVectors(axisOf(middle.quaternion),vec3Normalize(add(away,across,-.35))),middle.quaternion));
      middle=sectionAt(mix(pointOn(middle,mainJoint),add(add(bed,away,.9),across,-.2),settle),quatSlerpShortest(middle.quaternion,lyingBay,settle));
      if(down) mainRing=mix(mainRing,add([end[0],floor+.04,end[2]],across,-R.mainRingM),smoothGyroStep(.2,1.5,l));
    }else middle=aft;
    const top=pointOn(middle,joint);
    const ringRest=add(add([times.simulated || m>=0?top[0]:ground[0],floor+.04,times.simulated || m>=0?top[2]:ground[2]],away,1.5),across,-.5);
    ring=mix(ring,ringRest,settle);
    // The nose touches first and then lies down.
    const lying=vec3Normalize(add(across,away,.35)),hungAxis=axisOf(forward.quaternion);
    const laid=quatNormalize(quatMul(quatBetweenGyroVectors(hungAxis,lying),forward.quaternion));
    forward={quaternion:quatSlerpShortest(forward.quaternion,laid,drop),center:mix(forward.center,add(add([ringRest[0],floor+.085,ringRest[2]],across,1.5),away,.1),drop)};
    for(const [section,low,high]of [[middle,mainJoint,joint],[forward,-forwardHalf,forwardHalf]]){
      const rise=floor+.075-Math.min(pointOn(section,low)[1],pointOn(section,high)[1]);if(rise>0) section.center[1]+=rise;
    }
    ring[1]=Math.max(ring[1],floor+.04);
  }
  const forwardAxis=axisOf(forward.quaternion);
  const cords=[
    [pointOn(middle,joint+R.couplerM),ring,R.cordM],
    [add(forward.center,forwardAxis,-forwardHalf),ring,R.noseDropM+.35]
  ];
  if(m>=0) cords.push([pointOn(aft,mainJoint),mainRing,R.mainRingM],[pointOn(middle,mainJoint-R.couplerM),mainRing,R.mainCordM-R.mainRingM-R.couplerM]);
  const canopies=[],collapse=down?smoothGyroStep(.3,3.4,l):0;
  const place=(spec,seconds,{colors,rest:restOffset,anchor=ring,opening=null,direction=up,limp=0})=>{
    const extend=smoothGyroStep(0,.55,seconds-.1),inflation=getGyroCanopyInflation(seconds,spec)*(1-.86*limp);
    const breathing=1+.012*Math.sin(seconds*5.3)*Math.min(1,inflation)*(1-collapse);
    const open=add(anchor,direction,.12+spec.lineM*extend);
    // The main leaves the lower gap and passes beside the bay on its way up.
    const flying=opening?add(mix(opening,open,extend),across,.45*Math.sin(Math.PI*extend)):open;
    const resting=add(add([anchor[0],ground[1]+.03,anchor[2]],away,restOffset[0]),across,restOffset[1]);
    const skirt=mix(flying,resting,collapse),axis=vec3Normalize(mix(direction,[0,1,0],collapse));
    canopies.push({skirt,axis,radiusM:spec.radiusM*(spec.packed+(1-spec.packed)*(inflation+(limp*.6*collapse)))*breathing*(1+.1*collapse),
      heightM:spec.radiusM*(1.05-.35*Math.min(1,inflation)+.35*limp)*Math.max(.08,extend)*(1-.87*collapse),gores:spec.gores,collapse,colors,seconds,inflation:Math.min(1,inflation),groundM:down?ground[1]:early>0?0:-Infinity,anchor});
  };
  const colors=R.canopyColors;
  if(m>=0){
    place(R.main,m,{colors:colors.main,rest:[-1.5,-2.9],anchor:mainRing,opening:boosterTop});
    // The slow descent leaves the drogue almost no air: it trails limp beside its own harness, far below the main.
    const lean=smoothGyroStep(.1,1.6,m)*.62+.05*Math.sin(m*1.7)*Math.min(1,m/2)*rest;
    place(R.drogue,t,{colors:colors.drogue,rest:[.3,-1.35],direction:add(up.map(value=>value*Math.cos(lean)),away,Math.sin(lean)),limp:.85*smoothGyroStep(.2,1.6,m)});
  }else place(R.drogue,t,{colors:colors.drogue,rest:[1.6,-.35]});
  return {aft,middle,forward,ring,mainRing:m>=0?mainRing:null,cords,canopies,groundM:down?ground[1]:early>0?0:-Infinity};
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
  const opened=smoothGyroStep(0,2,times.deployed),main=times.main>=0?smoothGyroStep(0,.9,times.main):0,tail=times.main>=0?smoothGyroStep(.9,2.9,times.main):0,landed=times.landed>=0?smoothGyroStep(.2,3.2,times.landed):0;
  const airborne=1.25+(2.1-1.25)*main+(-.7-2.1)*tail,extent=6+(11.4-6)*main+(12.6-11.4)*tail,mix=(a,b,t)=>a+(b-a)*t;
  // First keep the opening canopy in view, then make room for what hangs below the booster.
  const slide=landed*(times.main>=0?-1.6:-2);
  return {extentM:mix(mix(GYRO_RECOVERY.lengthM,extent,opened),times.main>=0?10:9.5,landed),
    offsetM:[slide*GYRO_RECOVERY.side[0],mix(airborne*opened,-1.1,landed),slide*GYRO_RECOVERY.side[2]]};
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
  const middle=(getGyroRecoveryJointM()+GYRO_RECOVERY.lengthM/2)/2,axis=quatRotateVector(pose.forward.quaternion,[0,1,0]);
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
  // Swivels: one for the drogue harness, one for the main at the booster.
  for(const swivel of [pose.ring,pose.mainRing]) if(swivel) drawGyroColorGeometry(buildGyroDotGeometry(place(swivel),view,.035/units,[.66,.68,.70]),gl.TRIANGLES,viewProj);
  gl.depthMask(true);
}
function syncGyroRecoveryNote(visible){
  const note=document.getElementById("gyroRecoveryNote");
  if(note) note.hidden=!visible || gyroRecoveryState.source!=="signal";
}
