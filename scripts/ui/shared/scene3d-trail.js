/* Flight path drawing. Screen-space width stays constant, so the path reads the same at every zoom. */
const GYRO_TRAIL_STYLE=Object.freeze({halfWidthPx:3.5,apogeePx:5,minimumDropM:1.5});
// Cross-section stops: [offset in half widths, brightness, opacity]. A dark soft rim separates the
// path from bright ground, and the lit middle gives the flat ribbon a rounded body.
const GYRO_TRAIL_PROFILE=Object.freeze([
  [-2.1,0,0],[-1.25,0,.26],[-.95,.66,1],[-.2,1,1],[.3,1.16,1],[.95,.66,1],[1.25,0,.26],[2.1,0,0]
]);
const GYRO_STROKE_PROFILE=Object.freeze([[-1.6,1,0],[-.6,1,1],[.6,1,1],[1.6,1,0]]);

// Round cord: lit middle, shaded sides and a thin dark contour against bright ground.
const GYRO_CORD_PROFILE=Object.freeze([[-1.8,.1,0],[-1.1,.25,.42],[-.7,.72,1],[.15,1.05,1],[.75,.6,1],[1.1,.2,.42],[1.8,.1,0]]);

// One triangle strip per call: neighbouring bands are joined by degenerate triangles.
function buildGyroTrailGeometry(points,eye,width,colorAt,profile=GYRO_TRAIL_PROFILE){
  const total=points?.length||0;
  if(total<2) return {pos:new Float32Array(0),col:new Float32Array(0),count:0};
  const bands=profile.length-1,count=bands*(total*2+2)-2;
  const pos=new Float32Array(count*3),col=new Float32Array(count*4),sides=new Float32Array(total*3),colors=[];
  for(let i=0;i<total;i++){
    const point=points[i],previous=points[Math.max(0,i-1)],next=points[Math.min(total-1,i+1)];
    const tangent=[next.x-previous.x,next.y-previous.y,next.z-previous.z];
    let side=vec3Cross([eye[0]-point.x,eye[1]-point.y,eye[2]-point.z],tangent),length=vec3Length(side);
    if(length<1e-12){side=vec3Cross([0,1,0],tangent);length=vec3Length(side);}
    if(length<1e-12){side=[1,0,0];length=1;}
    const half=width(point)/length;
    for(let axis=0;axis<3;axis++) sides[i*3+axis]=side[axis]*half;
    colors.push(colorAt(i/(total-1),i));
  }
  let cursor=0;
  const add=(i,stop)=>{
    const point=points[i],color=colors[i],[offset,brightness,opacity]=stop;
    pos[cursor*3]=point.x+sides[i*3]*offset;pos[cursor*3+1]=point.y+sides[i*3+1]*offset;pos[cursor*3+2]=point.z+sides[i*3+2]*offset;
    for(let channel=0;channel<3;channel++) col[cursor*4+channel]=Math.min(1,color[channel]*brightness);
    col[cursor*4+3]=color[3]*opacity;cursor++;
  };
  for(let band=0;band<bands;band++){
    if(band) add(0,profile[band]);
    for(let i=0;i<total;i++){add(i,profile[band]);add(i,profile[band+1]);}
    if(band<bands-1) add(total-1,profile[band+1]);
  }
  return {pos,col,count:cursor};
}

function mergeGyroStrips(strips){
  const parts=strips.filter(strip=>strip.count),count=parts.reduce((sum,strip)=>sum+strip.count+2,-2);
  if(!parts.length) return {pos:new Float32Array(0),col:new Float32Array(0),count:0};
  const pos=new Float32Array(count*3),col=new Float32Array(count*4);let cursor=0;
  const copy=(strip,from,to)=>{pos.set(strip.pos.subarray(from*3,to*3),cursor*3);col.set(strip.col.subarray(from*4,to*4),cursor*4);cursor+=to-from;};
  parts.forEach((strip,index)=>{
    if(index) copy(strip,0,1);
    copy(strip,0,strip.count);
    if(index<parts.length-1) copy(strip,strip.count-1,strip.count);
  });
  return {pos,col,count};
}

// Camera-facing dot with a soft dark rim.
function buildGyroDotGeometry(point,view,radius,color,opacity=1){
  const right=[view[0],view[4],view[8]],up=[view[1],view[5],view[9]],pos=[],col=[],segments=28;
  const stops=[[0,1,1],[.72,1,1],[.9,.12,.6],[1.7,0,0]];
  const add=(stop,index)=>{
    const angle=index/segments*Math.PI*2,x=Math.cos(angle)*stop[0]*radius,y=Math.sin(angle)*stop[0]*radius;
    pos.push(point.x+right[0]*x+up[0]*y,point.y+right[1]*x+up[1]*y,point.z+right[2]*x+up[2]*y);
    col.push(color[0]*stop[1],color[1]*stop[1],color[2]*stop[1],stop[2]*opacity);
  };
  for(let ring=0;ring<stops.length-1;ring++)for(let i=0;i<segments;i++){
    const a=stops[ring],b=stops[ring+1];
    add(a,i);add(b,i);add(b,i+1);add(a,i);add(b,i+1);add(a,i+1);
  }
  return {pos,col,count:pos.length/3};
}

function getGyroTrailApogee(points,metersPerUnit){
  let peak=0;
  for(let i=1;i<points.length;i++)if(points[i].y>points[peak].y)peak=i;
  const units=getGyroSceneMetersPerUnit(metersPerUnit),rise=(points[peak].y-points[0].y)*units,drop=(points[peak].y-points.at(-1).y)*units;
  return peak>0 && drop>Math.max(GYRO_TRAIL_STYLE.minimumDropM,rise*.001) ? points[peak] : null;
}

function drawGyroColorGeometry(mesh,mode,viewProj){
  if(!mesh.count) return;
  const gl=gyroGl.gl,line=gyroGl.line;
  gl.bindBuffer(gl.ARRAY_BUFFER,line.trailPosBuf);gl.bufferData(gl.ARRAY_BUFFER,mesh.pos instanceof Float32Array?mesh.pos:new Float32Array(mesh.pos),gl.DYNAMIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER,line.trailColBuf);gl.bufferData(gl.ARRAY_BUFFER,mesh.col instanceof Float32Array?mesh.col:new Float32Array(mesh.col),gl.DYNAMIC_DRAW);
  drawLineBatch(line.trailPosBuf,line.trailColBuf,mode,mesh.count,viewProj);
}
function getGyroPixelWidth(view,pixels){
  const height=gyroGl.canvas.clientHeight||gyroGl.height;
  return point=>getGyroSceneStrokeHalfWidth(point,view,height,pixels,gyroGl.orthographicSpan);
}
function drawGyroTrail(points,stageId,view,viewProj,eye,metersPerUnit,vehicleClearanceM=0){
  if(!points || points.length<2) return;
  const gl=gyroGl.gl,colors=getGyroSceneTrailColors(points,metersPerUnit,stageId);
  // Below an open canopy the path steps back so that it does not read as another cord.
  const end=points.at(-1),units=getGyroSceneMetersPerUnit(metersPerUnit);
  const clearance=point=>vehicleClearanceM>0?smoothGyroStep(.6,1.5,Math.hypot(point.x-end.x,point.y-end.y,point.z-end.z)*units/vehicleClearanceM):1;
  gl.disable(gl.DEPTH_TEST);
  drawGyroColorGeometry(buildGyroTrailGeometry(points,eye,getGyroPixelWidth(view,GYRO_TRAIL_STYLE.halfWidthPx),
    (t,i)=>[...colors[i],(.5+.46*t)*clearance(points[i])]),gl.TRIANGLE_STRIP,viewProj);
  const apogee=getGyroTrailApogee(points,metersPerUnit);
  if(apogee) drawGyroColorGeometry(buildGyroDotGeometry(apogee,view,getGyroPixelWidth(view,GYRO_TRAIL_STYLE.apogeePx)(apogee),[.97,.97,.95]),gl.TRIANGLES,viewProj);
  gl.enable(gl.DEPTH_TEST);
}
