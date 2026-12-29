/* Geographic ground for the 3D scene, centered on the GPS launch origin of the current session.
 * Everything is in meters at 1:1 scale. World axes are -X east, +Y up, +Z north, so the map is not mirrored.
 * Elevation: Terrain Tiles on AWS (Mapzen/Tilezen). Imagery: OpenStreetMap, only the tiles covering this ground.
 */
const GYRO_TERRAIN=Object.freeze({
  spanM:12000, gridSize:193, elevationZoom:13, textureSize:2048,
  // One sheet for the horizon, two sharper ones around the site so roads and names stay legible up close.
  // [zoom, covered width, distance where the sharper sheet hands over]
  mapLevels:Object.freeze([
    Object.freeze({zoom:14,spanM:12000,fadeFromM:0,fadeToM:0}),
    Object.freeze({zoom:16,spanM:3200,fadeFromM:1800,fadeToM:2800}),
    Object.freeze({zoom:18,spanM:640,fadeFromM:380,fadeToM:640})
  ]),
  flatRadiusM:160, blendRadiusM:420, originToleranceM:30, retryMs:30000, revealMs:900,
  elevationUrl:"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
});
const gyroTerrainState={status:"idle",requestToken:0,retryAt:0,originLat:NaN,originLon:NaN,readyAt:0,mesh:null};

function getGyroTerrainOffsetM(latA,lonA,latB,lonB){
  return Math.hypot((latA-latB)*111320,(lonA-lonB)*111320*Math.cos(latA*DEG_TO_RAD));
}
function isSimulatedLaunchSite(){
  return welcomeSimulationMode==="flight" || (simEnabled && !isReplayDataSourceActive && !isReplayScreenActive);
}
// Only an origin accepted from GPS in this session may select a real place.
// The simulator publishes GPS at its launch site, so that point is known before it starts.
function getGyroTerrainOrigin(){
  const lat=gyroPathState.originLat,lon=gyroPathState.originLon;
  if(lat!=null && lon!=null && Number.isFinite(Number(lat)) && Number.isFinite(Number(lon))) return {lat:Number(lat),lon:Number(lon)};
  return isSimulatedLaunchSite() ? {lat:SIM_LAUNCH_SITE.lat,lon:SIM_LAUNCH_SITE.lon} : null;
}
function isGyroTerrainAtOrigin(origin){
  return !!origin && getGyroTerrainOffsetM(origin.lat,origin.lon,gyroTerrainState.originLat,gyroTerrainState.originLon)<=GYRO_TERRAIN.originToleranceM;
}
function isGyroTerrainVisible(){
  return gyroTerrainState.status==="ready" && !!gyroGl?.terrain?.count && isGyroTerrainAtOrigin(getGyroTerrainOrigin());
}
function getGyroTerrainReveal(){
  return smoothGyroStep(0,1,(Date.now()-gyroTerrainState.readyAt)/GYRO_TERRAIN.revealMs);
}

function gyroTerrainWorldPixel(lat,lon,zoom){
  const scale=256*2**zoom,sin=Math.sin(clampLocal(lat,-85.05112878,85.05112878)*DEG_TO_RAD);
  return {x:(lon+180)/360*scale,y:(.5-Math.log((1+sin)/(1-sin))/(4*Math.PI))*scale};
}
function getGyroTerrainTileWindow(lat,lon,zoom,spanM=GYRO_TERRAIN.spanM){
  const metersPerPixel=Math.cos(lat*DEG_TO_RAD)*40075016.686/(256*2**zoom),span=spanM/metersPerPixel;
  const center=gyroTerrainWorldPixel(lat,lon,zoom),left=center.x-span/2,top=center.y-span/2;
  const minX=Math.floor(left/256),minY=Math.floor(top/256),maxX=Math.floor((left+span)/256),maxY=Math.floor((top+span)/256);
  return {zoom,metersPerPixel,span,minX,minY,maxX,maxY,left:left-minX*256,top:top-minY*256,
    width:(maxX-minX+1)*256,height:(maxY-minY+1)*256};
}
async function loadGyroTerrainTiles(area,urls,isCurrent){
  const canvas=document.createElement("canvas");
  canvas.width=area.width;canvas.height=area.height;
  const ctx=canvas.getContext("2d",{willReadFrequently:true});
  if(!ctx) throw new Error("terrain canvas unavailable");
  const jobs=[];
  for(let y=area.minY;y<=area.maxY;y++)for(let x=area.minX;x<=area.maxX;x++) jobs.push((async()=>{
    let failure;
    for(const url of urls){
      try{
        const response=await fetch(url.replace("{z}",area.zoom).replace("{x}",x).replace("{y}",y),{mode:"cors"});
        if(!response.ok) throw new Error("tile "+response.status);
        const image=await createImageBitmap(await response.blob());
        if(isCurrent()) ctx.drawImage(image,(x-area.minX)*256,(y-area.minY)*256,256,256);
        image.close();
        return;
      }catch(error){failure=error;}
    }
    throw failure;
  })());
  await Promise.all(jobs);
  return {canvas,ctx};
}

function createGyroTerrainHeightSampler(heights,width,height,area){
  const read=(x,y)=>heights[clampLocal(y,0,height-1)*width+clampLocal(x,0,width-1)];
  const raw=(eastM,northM)=>{
    // Pixel values describe pixel centers.
    const x=area.left+area.span/2+eastM/area.metersPerPixel-.5,y=area.top+area.span/2-northM/area.metersPerPixel-.5;
    const x0=Math.floor(x),y0=Math.floor(y),fx=x-x0,fy=y-y0;
    return (read(x0,y0)*(1-fx)+read(x0+1,y0)*fx)*(1-fy)+(read(x0,y0+1)*(1-fx)+read(x0+1,y0+1)*fx)*fy;
  };
  const base=raw(0,0);
  // A level launch site keeps the pad, the guides and the 1 m grid on one plane.
  return (eastM,northM)=>(raw(eastM,northM)-base)*smoothGyroStep(GYRO_TERRAIN.flatRadiusM,GYRO_TERRAIN.blendRadiusM,Math.hypot(eastM,northM));
}
function buildGyroTerrainMesh(heightAt){
  const size=GYRO_TERRAIN.gridSize,half=GYRO_TERRAIN.spanM/2,pos=[],norm=[],uv=[],index=[];
  // Rows are packed near the launch site and widen toward the horizon.
  const axis=Array.from({length:size},(_,i)=>{const u=i/(size-1)*2-1;return Math.sign(u)*half*(.15*Math.abs(u)+.85*Math.abs(u)**2.2);});
  for(const north of axis)for(const east of axis){
    const h=heightAt(east,north),d=15;
    pos.push(-east,h,north);
    norm.push(...vec3Normalize([(heightAt(east+d,north)-heightAt(east-d,north))/(2*d),1,-(heightAt(east,north+d)-heightAt(east,north-d))/(2*d)]));
    uv.push((east+half)/(2*half),(half-north)/(2*half));
  }
  for(let row=0;row<size-1;row++)for(let col=0;col<size-1;col++){
    const a=row*size+col,b=a+1,c=a+size,d=c+1;index.push(a,c,b,b,c,d);
  }
  return {pos,norm,uv,index,count:index.length};
}
async function requestGyroTerrainMap(lat,lon,level,isCurrent){
  const {zoom,spanM}=GYRO_TERRAIN.mapLevels[level],area=getGyroTerrainTileWindow(lat,lon,zoom,spanM);
  const map=await loadGyroTerrainTiles(area,STATUS_MAP_TILE_SOURCES.slice(0,2).map(source=>source.url),isCurrent);
  if(!isCurrent()) return null;
  const texture=document.createElement("canvas"),size=GYRO_TERRAIN.textureSize;
  texture.width=texture.height=size;
  const ctx=texture.getContext("2d");ctx.imageSmoothingQuality="high";
  ctx.drawImage(map.canvas,area.left,area.top,area.span,area.span,0,0,size,size);
  return texture;
}
async function requestGyroTerrainMesh(lat,lon,isCurrent){
  const elevationArea=getGyroTerrainTileWindow(lat,lon,GYRO_TERRAIN.elevationZoom);
  const [elevation,texture]=await Promise.all([
    loadGyroTerrainTiles(elevationArea,[GYRO_TERRAIN.elevationUrl],isCurrent),
    requestGyroTerrainMap(lat,lon,0,isCurrent).catch(error=>{
      console.warn("[gyro] map imagery unavailable, using relief only:",error);return null;
    })
  ]);
  if(!isCurrent()) return null;
  const {width,height}=elevationArea,pixels=elevation.ctx.getImageData(0,0,width,height).data,heights=new Float32Array(width*height);
  for(let i=0;i<heights.length;i++) heights[i]=pixels[i*4]*256+pixels[i*4+1]+pixels[i*4+2]/256-32768;
  const heightAt=createGyroTerrainHeightSampler(heights,width,height,elevationArea);
  return {...buildGyroTerrainMesh(heightAt),heightAt,texture};
}
// Sharper sheets arrive after the terrain is already on screen. Without them the wide sheet remains.
async function loadGyroTerrainDetail(lat,lon,isCurrent){
  for(let level=1;level<GYRO_TERRAIN.mapLevels.length;level++){
    try{
      const texture=await requestGyroTerrainMap(lat,lon,level,isCurrent);
      if(!texture || !isCurrent()) return;
      setGyroTerrainTexture(level,texture);requestGyroSceneRender();
    }catch(error){console.warn("[gyro] detailed map imagery unavailable:",error);return;}
  }
}

function createGyroTerrainGl(gl){
  const vertex=`
    attribute vec3 aPos;
    attribute vec3 aNorm;
    attribute vec2 aUv;
    uniform mat4 uViewProj;
    uniform float uMetersPerUnit;
    uniform vec3 uEyeM;
    varying vec2 vUv;
    varying vec3 vNorm;
    varying float vRadius;
    varying float vRange;
    varying float vHeight;
    void main(){
      vUv = aUv;
      vNorm = aNorm;
      vRadius = length(aPos.xz) / ${(GYRO_TERRAIN.spanM/2).toFixed(1)};
      vRange = length(aPos - uEyeM) / 10000.0;
      vHeight = aPos.y / 1000.0;
      gl_Position = uViewProj * vec4(aPos / uMetersPerUnit, 1.0);
    }`;
  const fragment=`
    #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
    #else
    precision mediump float;
    #endif
    uniform sampler2D uMap0;
    uniform sampler2D uMap1;
    uniform sampler2D uMap2;
    uniform vec3 uMapReady;
    uniform float uReveal;
    uniform vec3 uLightDir;
    uniform vec3 uHorizonColor;
    varying vec2 vUv;
    varying vec3 vNorm;
    varying float vRadius;
    varying float vRange;
    varying float vHeight;
    float sheet(vec2 uv, float from, float to){
      vec2 edge = abs(uv - 0.5) * 2.0;
      return (1.0 - smoothstep(0.86, 0.98, max(edge.x, edge.y))) * (1.0 - smoothstep(from, to, vRange));
    }
    void main(){
      vec3 normal = normalize(vNorm);
      vec2 uv1 = (vUv - 0.5) * ${(GYRO_TERRAIN.spanM/GYRO_TERRAIN.mapLevels[1].spanM).toFixed(4)} + 0.5;
      vec2 uv2 = (vUv - 0.5) * ${(GYRO_TERRAIN.spanM/GYRO_TERRAIN.mapLevels[2].spanM).toFixed(4)} + 0.5;
      vec3 map = texture2D(uMap0, vUv).rgb;
      map = mix(map, texture2D(uMap1, uv1).rgb, uMapReady.y * sheet(uv1, ${GYRO_TERRAIN.mapLevels[1].fadeFromM/10000}, ${GYRO_TERRAIN.mapLevels[1].fadeToM/10000}));
      map = mix(map, texture2D(uMap2, uv2).rgb, uMapReady.z * sheet(uv2, ${GYRO_TERRAIN.mapLevels[2].fadeFromM/10000}, ${GYRO_TERRAIN.mapLevels[2].fadeToM/10000}));
      vec3 relief = mix(vec3(0.45, 0.49, 0.44), vec3(0.55, 0.55, 0.52), clamp(vHeight * 1.6 + 0.2, 0.0, 1.0));
      // Same hues as the printed map, but softer and at middle brightness so white vehicle and HUD stay readable.
      vec3 soft = mix(vec3(dot(map, vec3(0.299, 0.587, 0.114))), map, 0.58);
      vec3 color = mix(relief, soft * soft * 0.26 + soft * 0.35, uMapReady.x);
      float sun = max(dot(normal, normalize(uLightDir)), 0.0);
      color *= 0.54 + 0.70 * sun;
      float haze = 1.0 - exp(-vRange * vRange * 2.2);
      haze = max(haze * 0.82, smoothstep(0.62, 0.98, vRadius));
      gl_FragColor = vec4(mix(color, uHorizonColor, haze), uReveal);
    }`;
  const prog=createGyroProgram(gl,vertex,fragment),terrain={prog,count:0,posBuf:null,normBuf:null,uvBuf:null,indexBuf:null,textures:GYRO_TERRAIN.mapLevels.map(()=>null),blank:createGyroTerrainTexture(gl,null)};
  for(const name of ["aPos","aNorm","aUv"]) terrain[name]=gl.getAttribLocation(prog,name);
  for(const name of ["uViewProj","uMetersPerUnit","uEyeM","uMap0","uMap1","uMap2","uMapReady","uReveal","uLightDir","uHorizonColor"]) terrain[name]=gl.getUniformLocation(prog,name);
  return terrain;
}
function createGyroTerrainTexture(gl,source){
  const texture=gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D,texture);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
  if(source) gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,source);
  else gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([242,239,233,255]));
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  gl.generateMipmap(gl.TEXTURE_2D);
  // Shallow viewing angles would otherwise smear the map a short way from the pad.
  const anisotropy=gl.getExtension("EXT_texture_filter_anisotropic");
  if(anisotropy) gl.texParameterf(gl.TEXTURE_2D,anisotropy.TEXTURE_MAX_ANISOTROPY_EXT,Math.min(16,gl.getParameter(anisotropy.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
  gl.bindTexture(gl.TEXTURE_2D,null);
  return texture;
}
function setGyroTerrainTexture(level,source){
  const {gl,terrain}=gyroGl,previous=terrain.textures[level];
  if(previous) gl.deleteTexture(previous);
  terrain.textures[level]=source?createGyroTerrainTexture(gl,source):null;
}
function releaseGyroTerrainGl(gl,terrain){
  for(const key of ["posBuf","normBuf","uvBuf","indexBuf"]){if(terrain[key]) gl.deleteBuffer(terrain[key]);terrain[key]=null;}
  terrain.textures.forEach((texture,level)=>{if(texture) gl.deleteTexture(texture);terrain.textures[level]=null;});
  terrain.count=0;
}
function applyGyroTerrainMeshToGl(mesh){
  if(!gyroGl?.terrain || !mesh?.count) return false;
  const {gl,terrain}=gyroGl;
  releaseGyroTerrainGl(gl,terrain);
  terrain.posBuf=createGyroArrayBuffer(gl,mesh.pos,gl.STATIC_DRAW);
  terrain.normBuf=createGyroArrayBuffer(gl,mesh.norm,gl.STATIC_DRAW);
  terrain.uvBuf=createGyroArrayBuffer(gl,mesh.uv,gl.STATIC_DRAW);
  terrain.indexBuf=gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,terrain.indexBuf);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(mesh.index),gl.STATIC_DRAW);
  setGyroTerrainTexture(0,mesh.texture);
  terrain.count=mesh.count;
  return true;
}
function ensureGyroTerrain(){
  if(!gyroGl || getGyroPreviewMode()!=="3d") return;
  const origin=getGyroTerrainOrigin(),state=gyroTerrainState;
  if(!origin) return;
  if(isGyroTerrainAtOrigin(origin) && (state.status==="ready" || state.status==="loading" || (state.status==="error" && Date.now()<state.retryAt))) return;
  const token=++state.requestToken,isCurrent=()=>token===state.requestToken;
  Object.assign(state,{status:"loading",originLat:origin.lat,originLon:origin.lon,mesh:null});
  requestGyroTerrainMesh(origin.lat,origin.lon,isCurrent).then(mesh=>{
    if(!mesh || !isCurrent()) return;
    if(!applyGyroTerrainMeshToGl(mesh)) throw new Error("terrain GPU upload failed");
    // Vertex arrays now live on the GPU; only height queries stay in memory.
    Object.assign(state,{mesh:{heightAt:mesh.heightAt},status:"ready",readyAt:Date.now()});
    requestGyroSceneRender();setTimeout(requestGyroSceneRender,500);
    void loadGyroTerrainDetail(origin.lat,origin.lon,isCurrent);
  }).catch(error=>{
    if(!isCurrent()) return;
    Object.assign(state,{status:"error",retryAt:Date.now()+GYRO_TERRAIN.retryMs,mesh:null});
    console.warn("[gyro] terrain unavailable, using grid fallback:",error);
  });
}
function syncGyroTerrainCredit(visible){
  const credit=document.getElementById("gyroTerrainCredit"),simulated=useGyroLaunchPadScene();
  if(credit) credit.hidden=!visible;
  // The PC flight view has one line at the bottom centre for both the map and this ground.
  const source=document.querySelector("#cameraMapCredit [data-terrain-source]");
  if(source) source.hidden=!visible;
  document.querySelectorAll("[data-terrain-heading]").forEach(node=>{node.hidden=!visible || simulated;});
}
// Keep the camera above hillsides as it orbits or zooms out.
// The level launch site allows a low eye; elsewhere the drawn ground is coarser than its heights.
function getGyroTerrainEyeFloor(eye,metersPerUnit){
  const units=getGyroSceneMetersPerUnit(metersPerUnit),east=-eye[0]*units,north=eye[2]*units;
  return (gyroTerrainState.mesh.heightAt(east,north)+.6+1.4*smoothGyroStep(GYRO_TERRAIN.flatRadiusM-40,GYRO_TERRAIN.flatRadiusM,Math.hypot(east,north)))/units;
}
function liftGyroEyeAboveTerrain(eye,metersPerUnit){return [eye[0],Math.max(eye[1],getGyroTerrainEyeFloor(eye,metersPerUnit)),eye[2]];}
function drawGyroTerrain(viewProj,eye,style,metersPerUnit){
  const {gl,terrain}=gyroGl,units=getGyroSceneMetersPerUnit(metersPerUnit);
  gl.useProgram(terrain.prog);
  bindGyroVertexAttributes([terrain.aPos,terrain.aNorm,terrain.aUv]);
  for(const [buffer,attribute,size] of [[terrain.posBuf,terrain.aPos,3],[terrain.normBuf,terrain.aNorm,3],[terrain.uvBuf,terrain.aUv,2]]){
    gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.vertexAttribPointer(attribute,size,gl.FLOAT,false,0,0);
  }
  gl.uniformMatrix4fv(terrain.uViewProj,false,new Float32Array(viewProj));
  gl.uniform1f(terrain.uMetersPerUnit,units);
  gl.uniform3f(terrain.uEyeM,eye[0]*units,eye[1]*units,eye[2]*units);
  gl.uniform3fv(terrain.uMapReady,terrain.textures.map(texture=>texture?1:0));
  gl.uniform1f(terrain.uReveal,getGyroTerrainReveal());
  gl.uniform3fv(terrain.uLightDir,style.lightDir);
  gl.uniform3fv(terrain.uHorizonColor,style.fogColor);
  terrain.textures.forEach((texture,level)=>{
    gl.activeTexture(gl.TEXTURE0+level);gl.bindTexture(gl.TEXTURE_2D,texture||terrain.blank);gl.uniform1i(terrain["uMap"+level],level);
  });
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,terrain.indexBuf);
  gl.drawElements(gl.TRIANGLES,terrain.count,gl.UNSIGNED_SHORT,0);
  gl.activeTexture(gl.TEXTURE0);
}
