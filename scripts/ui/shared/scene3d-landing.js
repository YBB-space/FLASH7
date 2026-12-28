/* Estimated landing point on the 3D ground. The estimate itself comes only from the shared recovery
 * estimator (GPS position plus barometric descent); this file never derives one from the 3D path. */
const gyroLandingState={estimate:null,east:NaN,north:NaN,radiusM:0,opacity:0,updatedAt:0,dt:0,labelText:"",
  touchdown:false,grid:{east:0,north:0,opacity:0}};
// Just past apogee the fall is so slow that the estimate covers kilometers; it is not a place yet.
const GYRO_LANDING_MAX_RADIUS_M=1200;
const GYRO_LANDING_COLOR=Object.freeze([.92,.95,.97]);

function setGyroLandingEstimate(snapshot){
  const landing=snapshot?.landing;
  // Only while descending: a touchdown report has its own place, the vehicle itself.
  gyroLandingState.touchdown=landing?.state==="reported" || landing?.state==="inferred";
  gyroLandingState.estimate=landing && (landing.state==="descent" || landing.state==="provisional") &&
    landing.radiusM<=GYRO_LANDING_MAX_RADIUS_M ? landing : null;
}
// Follow new estimates without jumping; fade in and out.
function stepGyroLandingMarker(origin,now=Date.now()){
  const state=gyroLandingState,dt=clampLocal((now-state.updatedAt)/1000,0,.25),estimate=origin?state.estimate:null;
  state.updatedAt=now;state.dt=dt;
  if(estimate){
    const target=window.Flash7.recovery.offset(origin,estimate);
    if(!Number.isFinite(state.east) || state.opacity<=0) Object.assign(state,{east:target.east,north:target.north,radiusM:estimate.radiusM});
    const follow=1-Math.exp(-dt/.7);
    state.east+=(target.east-state.east)*follow;state.north+=(target.north-state.north)*follow;
    state.radiusM+=(estimate.radiusM-state.radiusM)*follow;
  }
  state.opacity=clampLocal(state.opacity+(estimate?1:-1)*dt/.5,0,1);
  return state.opacity>0 && Number.isFinite(state.east) ? state : null;
}
function getGyroLandingGroundPoint(east,north,units,heightAt){
  return {x:-east/units,y:((heightAt?heightAt(east,north):0)+.05)/units,z:north/units};
}
function buildGyroLandingRing(marker,radiusM,units,heightAt){
  return Array.from({length:97},(_,i)=>{
    const angle=i/96*Math.PI*2;
    return getGyroLandingGroundPoint(marker.east+Math.sin(angle)*radiusM,marker.north+Math.cos(angle)*radiusM,units,heightAt);
  });
}
// The metric floor lines of the launch pad, laid on the ground around the landing point. While descending they
// follow the estimate; after touchdown they stay under the vehicle itself.
function stepGyroLandingGrid(marker,vehicle){
  const grid=gyroLandingState.grid,target=gyroLandingState.touchdown?vehicle:marker && gyroLandingState.estimate?marker:null;
  if(target){
    const follow=grid.opacity>0?1-Math.exp(-gyroLandingState.dt/.3):1;
    grid.east+=(target.east-grid.east)*follow;grid.north+=(target.north-grid.north)*follow;
  }
  grid.opacity=clampLocal(grid.opacity+(target?1:-1)*gyroLandingState.dt/.5,0,1);
  return grid.opacity>0?grid:null;
}
// footprintM is the ground covered by one pixel: lines leave before they would crowd together, as at the pad.
function buildGyroLandingGridLines(grid,footprintM,units,heightAt){
  const site=GYRO_SITE_GRID,reach=Math.ceil(site.fadeToM),lines=[];
  const shown=step=>1-smoothGyroStep(.03125,.0625,footprintM/step),minor=site.minor*shown(1),major=site.major*shown(5),axis=site.axis*shown(25);
  // Next to the pad its own lines are already there.
  const apart=smoothGyroStep(site.fadeToM,site.fadeToM*2,Math.hypot(grid.east,grid.north))*grid.opacity;
  if(apart<=0) return lines;
  for(let line=-reach;line<=reach;line++){
    const strength=Math.min(site.max,minor+(line%5?0:major)+(line?0:axis))*apart;
    if(strength<.004) continue;
    for(const alongEast of [true,false]){
      const points=[],alpha=[];
      for(let along=-reach;along<=reach;along+=2){
        const east=alongEast?along:line,north=alongEast?line:along;
        points.push(getGyroLandingGroundPoint(grid.east+east,grid.north+north,units,heightAt));
        alpha.push(strength*(1-smoothGyroStep(site.fadeFromM,site.fadeToM,Math.hypot(east,north))));
      }
      lines.push({points,alpha});
    }
  }
  return lines;
}
function drawGyroLandingMarker(viewProj,view,eye,metersPerUnit,terrainVisible,vehiclePos){
  const units=getGyroSceneMetersPerUnit(metersPerUnit),marker=stepGyroLandingMarker(getGyroTerrainOrigin());
  const grid=stepGyroLandingGrid(marker,vehiclePos?{east:-vehiclePos.x*units,north:vehiclePos.z*units}:null);
  if(!marker) syncGyroLandingLabel(null);
  if(!marker && !grid) return;
  const gl=gyroGl.gl,heightAt=terrainVisible?gyroTerrainState.mesh.heightAt:null;
  const line=(points,pixels,alphaAt)=>buildGyroTrailGeometry(points,eye,getGyroPixelWidth(view,pixels),(_,i)=>[...GYRO_LANDING_COLOR,alphaAt(i)],GYRO_STROKE_PROFILE);
  gl.disable(gl.DEPTH_TEST);
  if(grid && gyroSceneView.grid){
    const center=getGyroLandingGroundPoint(grid.east,grid.north,units,heightAt),away=[eye[0]-center.x,eye[1]-center.y,eye[2]-center.z];
    const footprint=getGyroPixelWidth(view,1)(center)*2*units/Math.max(.08,Math.abs(away[1])/Math.max(1e-6,vec3Length(away)));
    const lines=buildGyroLandingGridLines(grid,footprint,units,heightAt);
    if(lines.length) drawGyroColorGeometry(mergeGyroStrips(lines.map(({points,alpha})=>line(points,.8,i=>alpha[i]))),gl.TRIANGLE_STRIP,viewProj);
  }
  if(marker){
    // One hairline for the area and a small point for the estimate: no tint, no rings inside rings.
    const center=getGyroLandingGroundPoint(marker.east,marker.north,units,heightAt),pixel=getGyroPixelWidth(view,1)(center);
    drawGyroColorGeometry(line(buildGyroLandingRing(marker,marker.radiusM,units,heightAt),.8,()=>.5*marker.opacity),gl.TRIANGLE_STRIP,viewProj);
    drawGyroColorGeometry(buildGyroDotGeometry(center,view,pixel*2.6,GYRO_LANDING_COLOR,.9*marker.opacity),gl.TRIANGLES,viewProj);
    syncGyroLandingLabel(marker,mat4TransformVec4(viewProj,center.x,center.y,center.z,1));
  }
  gl.enable(gl.DEPTH_TEST);
}
function syncGyroLandingLabel(marker,clip){
  const label=document.getElementById("gyroLandingLabel");
  if(!label) return;
  const width=gyroGl.canvas.clientWidth,height=gyroGl.canvas.clientHeight,estimate=gyroLandingState.estimate;
  const visible=!!marker && !!estimate && clip[3]>1e-5;
  label.hidden=!visible;
  if(!visible) return;
  const x=(clip[0]/clip[3]+1)*width/2,y=(1-clip[1]/clip[3])*height/2;
  // The badge floats just above the target. Outside the frame it waits at the edge, clear of the HUD
  // and the flight map in the lower right corner, and its arrow keeps turning toward the target.
  const overMap=height>=600?clampLocal((x-(width-370))/60,0,1)*75:0;
  const left=clampLocal(x,90,Math.max(90,width-90)),top=clampLocal(y-36,120,Math.max(120,height-Math.min(140,height*.3)-overMap));
  const seconds=Math.max(0,Math.round(estimate.etaSec));
  const text=`예상 착지 ${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,"0")} · 반경 약 ${Math.round(marker.radiusM/5)*5} m`;
  const [caption,badge]=label.children;
  if(text!==gyroLandingState.labelText) caption.textContent=gyroLandingState.labelText=text;
  badge.firstElementChild.style.transform=`rotate(${(Math.atan2(left-x,y-top)*180/Math.PI).toFixed(1)}deg)`;
  label.style.opacity=marker.opacity;
  label.style.transform=`translate(${left.toFixed(1)}px,${top.toFixed(1)}px)`;
}
