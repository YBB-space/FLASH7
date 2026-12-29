const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const near=(a,b,t=1e-6)=>assert.ok(Math.abs(a-b)<=t,`${a} != ${b}`);
const c=vm.createContext({console,Math,Date,DEG_TO_RAD:Math.PI/180,clampLocal:(n,a,b)=>Math.max(a,Math.min(b,n)),
 vec3Normalize:v=>{const n=Math.hypot(...v);return v.map(x=>x/n);},smoothGyroStep:(a,b,v)=>{const t=Math.max(0,Math.min(1,(v-a)/(b-a)));return t*t*(3-2*t);},
 getGyroSceneMetersPerUnit:v=>v,SIM_LAUNCH_SITE:{lat:31.04981,lon:-103.54731},
 gyroPathState:{originLat:null,originLon:null},welcomeSimulationMode:null,simEnabled:false,isReplayDataSourceActive:false,isReplayScreenActive:false,gyroGl:{terrain:{count:3}}});
vm.runInContext(fs.readFileSync('scripts/ui/shared/scene3d-terrain.js','utf8'),c);
const run=x=>vm.runInContext(x,c);
// A real vehicle without a GPS origin must never be placed on the default map point.
assert.equal(run('getGyroTerrainOrigin()'),null);
c.gyroPathState.originLat=36.5;c.gyroPathState.originLon=127.9;
assert.deepEqual({...run('getGyroTerrainOrigin()')},{lat:36.5,lon:127.9});
run('Object.assign(gyroTerrainState,{status:"ready",originLat:36.5,originLon:127.9})');assert.equal(run('isGyroTerrainVisible()'),true);
c.gyroPathState.originLat=36.51;assert.equal(run('isGyroTerrainVisible()'),false,'terrain of another place is hidden immediately');
c.gyroPathState.originLat=c.gyroPathState.originLon=null;assert.equal(run('isGyroTerrainVisible()'),false);
c.simEnabled=true;assert.equal(run('getGyroTerrainOrigin()').lat,31.04981,'simulation launches from its own site');
c.isReplayDataSourceActive=true;assert.equal(run('getGyroTerrainOrigin()'),null,'replay uses its recorded GPS only');c.isReplayDataSourceActive=false;
// Bounded requests: one zoom level each, only what covers the displayed ground.
for(const lat of [33,36.5,38.9])for(const level of [0,1,2]){const w=run(`getGyroTerrainTileWindow(${lat},127.9,GYRO_TERRAIN.mapLevels[${level}].zoom,GYRO_TERRAIN.mapLevels[${level}].spanM)`);assert.ok((w.maxX-w.minX+1)*(w.maxY-w.minY+1)<=64);assert.ok(w.left>=0&&w.top>=0&&w.left+w.span<=w.width+1e-6&&w.top+w.span<=w.height+1e-6);}
// Synthetic slope: 0.1 m/m up to the east, 0.05 m/m up to the north.
run(`const area={left:0,top:0,span:1200,metersPerPixel:10},heights=new Float32Array(1200*1200);
 for(let y=0;y<1200;y++)for(let x=0;x<1200;x++)heights[y*1200+x]=300+(x+.5-600)*10*.1-(y+.5-600)*10*.05;
 const heightAt=createGyroTerrainHeightSampler(heights,1200,1200,area),mesh=buildGyroTerrainMesh(heightAt);`);
near(run('heightAt(0,0)'),0);near(run('heightAt(100,100)'),0);near(run('heightAt(2000,0)'),200,1e-2);near(run('heightAt(0,2000)'),100,1e-2);near(run('heightAt(-2000,0)'),-200,1e-2);
const mesh=run('mesh');assert.ok(mesh.pos.length/3<65536);assert.ok(mesh.pos.every(Number.isFinite)&&mesh.norm.every(Number.isFinite));assert.ok(Math.max(...[...new Set(mesh.index)].slice(-1))<mesh.pos.length/3);
for(let i=0;i<mesh.pos.length/3;i+=97){const [x,y,z]=mesh.pos.slice(i*3,i*3+3),[u,v]=mesh.uv.slice(i*2,i*2+2);near(y,run(`heightAt(${-x},${z})`),1e-6);near(u,(-x+6000)/12000);near(v,(6000-z)/12000);}
// Camera on the uphill (east, -x) side is lifted; on the downhill side it is untouched.
run('gyroTerrainState.mesh={heightAt}');near(run('liftGyroEyeAboveTerrain([-500,1,0],4)')[1],(200+2)/4,1e-2);assert.equal(run('liftGyroEyeAboveTerrain([500,1,0],4)')[1],1);
console.log('FLASH7 terrain: PASS (session GPS origin only, bounded tiles, metric height, level pad, unmirrored axes, camera clearance)');
// The map follows a simulated site abroad (IREC, whichever one is selected now) and returns to Korea; an unknown place still stays inside Korea.
{
 const views=fs.readFileSync('scripts/flash7-views.js','utf8'),core=fs.readFileSync('scripts/flash7-core.js','utf8');
 const part=(text,from,to)=>text.slice(text.indexOf(from),text.indexOf(to,text.indexOf(from)));
 const calls=[],m=vm.createContext({simulated:false,isSimulatedLaunchSite:()=>m.simulated,updateStatusMapOfflineMarker(){},updateStatusMapHud(){},
  window:{L:{latLngBounds:b=>b}},statusMapState:{lat:34.96601,lon:127.83238,hasLiveFix:true,tileLayer:{options:{}},
  map:{getZoom:()=>12,setView:p=>calls.push(['view',...p]),setMaxBounds:b=>calls.push(['bounds',b&&b[0][1]])}}});
 vm.runInContext(part(core,'const STATUS_MAP_DEFAULT','const STATUS_MAP_TILE_SOURCES').replace(/SIM_LAUNCH_SITE = SIM_LAUNCH_SITES\.\w+/,'SIM_LAUNCH_SITE = SIM_LAUNCH_SITES.irec')
  +views.match(/^ *const STATUS_MAP_KR_BOUNDS = .*$/m)[0]+'\n'+part(views,'const STATUS_MAP_REGIONS','const FLIGHT_PHASE_GRAVITY')+part(views,'function getStatusMapRegion(','function clearStatusMapTileProbeTimer')+part(views,'function statusMapSetMarker(','async function copyTextSafe'),m);
 m.simulated=true;vm.runInContext('resetStatusMapToHome()',m);
 assert.deepEqual([m.statusMapState.lat,m.statusMapState.lon,m.statusMapState.hasLiveFix],[31.04981,-103.54731,false]);
 assert.deepEqual(calls.map(call=>call[0]),['bounds','view','bounds'],'bounds are released before moving to another region');
 assert.equal(m.statusMapState.tileLayer.options.bounds[0][1],-108);
 calls.length=0;m.simulated=false;vm.runInContext('resetStatusMapToHome()',m);
 assert.equal(m.statusMapState.lon,127.83238,'the simulated site must not stay on the map after simulation');
 calls.length=0;vm.runInContext('statusMapSetMarker(36.5,127.9,{})',m);assert.equal(calls.length,0,'a fix in the same region keeps the current view');
 vm.runInContext('statusMapSetMarker(10,10,{})',m);assert.deepEqual([m.statusMapState.lat,m.statusMapState.lon],[33,124.5]);
}
// A discarded tile layer leaves nothing behind on the map, and a map failure never stops a sample.
{
 const views=fs.readFileSync('scripts/flash7-views.js','utf8'),telemetry=fs.readFileSync('scripts/flash7-telemetry.js','utf8');
 const fn=name=>views.match(new RegExp('^    function '+name+'\\([\\s\\S]*?^    \\}\\n','m'))[0];
 // Same event rules as Leaflet: the layer detaches from the map in its own "remove" handler.
 class Events{constructor(){this.handlers={};}
  on(types,f){for(const type of types.split(' '))(this.handlers[type]??=[]).push(f);return this;}
  off(types,f){if(!types)this.handlers={};else for(const type of types.split(' '))this.handlers[type]=f?(this.handlers[type]||[]).filter(x=>x!==f):[];return this;}
  fire(type){for(const f of [...(this.handlers[type]||[])])f();}}
 class Layer extends Events{
  addTo(map){this._map=map;const reset=()=>this._map.getCenter();map.on('viewprereset',reset);this.on('remove',()=>map.off('viewprereset',reset));return this;}
  remove(){this._map=null;this.fire('remove');}}
 const frames=[],reported=[],map=new Events();map.getCenter=()=>[0,0];
 const m=vm.createContext({window:{L:{tileLayer:()=>new Layer(),latLngBounds:b=>b}},console:{warn(){}},requestAnimationFrame:f=>frames.push(f),setTimeout:()=>1,clearTimeout(){},
  STATUS_MAP_TILE_SOURCES:[{id:'a',url:'a'},{id:'b',url:'b'}],getStatusMapRegionBounds:()=>[],clearStatusMapTileProbeTimer(){},scheduleStatusMapTileProbe(){},isStatusMapViewportExpanded:()=>false,
  ensureStatusMapOfflineLayer(){},updateStatusMapOfflineMarker(){},updateStatusMapHud(){},reportSilentException:(source,e)=>reported.push([source,e.message]),
  el:{statusMap:{classList:{toggle(){}},querySelector:()=>null}},statusMapState:{tileLayer:null,tileLoadCount:0}});
 vm.runInContext(['silenceMapTileLayer','drawMapSafely','setStatusMapTileOffline','getStatusMapTileSource','attachStatusMapTileLayer'].map(fn).join(''),m);
 m.attachStatusMapTileLayer(map,0);const first=m.statusMapState.tileLayer;
 first.fire('tileerror');first.fire('load');assert.notEqual(m.statusMapState.tileLayer,first,'the next source replaces a failed one');
 frames.splice(0).forEach(f=>f());assert.equal(map.handlers.viewprereset.length,1,'the replaced layer left the map');map.fire('viewprereset');
 const second=m.statusMapState.tileLayer;second.fire('tileerror');second.fire('load');
 assert.equal(m.statusMapState.tileLayer,null);assert.equal(map.handlers.viewprereset.length,0,'offline removal leaves no handler');map.fire('viewprereset');
 m.drawMapSafely(()=>{throw new Error('map');});assert.deepEqual(reported,[['map','map']]);
 assert.match(telemetry,/drawMapSafely\(\(\)=>updateStatusMapFromTelemetry\(data\)\)/);
 assert.ok(!/(?:^|\s)updateStatusMapFromTelemetry\(data\);/m.test(telemetry));
}
