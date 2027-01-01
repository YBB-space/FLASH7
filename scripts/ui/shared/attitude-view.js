/* Attitude of the rocket as a small 3D picture on the telemetry screen and in the online viewer. It turns like the main
   3D view and is seen from the same side, but draws a shorter stand-in so that the tilt is easy to see in a small panel.
   One fin is coloured to show the roll. */
(root=>{
  'use strict';
  const RAD=Math.PI/180,EYE={yawDeg:222,pitchDeg:14,distance:7},HALF_HEIGHT=1.24,RAISE=.15;
  const multiply=(a,b)=>[a[0]*b[0]-a[1]*b[1]-a[2]*b[2]-a[3]*b[3],a[0]*b[1]+a[1]*b[0]+a[2]*b[3]-a[3]*b[2],
    a[0]*b[2]-a[1]*b[3]+a[2]*b[0]+a[3]*b[1],a[0]*b[3]+a[1]*b[2]-a[2]*b[1]+a[3]*b[0]];
  const unit=v=>{const length=Math.hypot(...v)||1;return v.map(n=>n/length);};
  const turn=(x,y,z,deg)=>{const half=deg*RAD/2,s=Math.sin(half);return [Math.cos(half),x*s,y*s,z*s];};
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const rotate=(q,v)=>{const u=[q[1],q[2],q[3]],t=cross(u,v).map(n=>n*2),s=cross(u,t);return v.map((n,i)=>n+q[0]*t[i]+s[i]);};

  // The nose points to +Y. The board and the ARAEA-I simulation count their angles differently, as in the main 3D view:
  // board 0/0/0 is upright (quatFromVehicleUiEuler); the simulation's pitch is the elevation (getGyroLaunchVehicleQuat).
  function pose([roll,pitch,yaw],elevation){
    if(!elevation) return unit(multiply(turn(0,1,0,yaw),multiply(turn(0,0,-1,pitch),turn(1,0,0,roll))));
    const up=Math.max(-90,Math.min(90,pitch))*RAD,nose=[-Math.cos(up)*Math.sin(yaw*RAD),Math.sin(up),Math.cos(up)*Math.cos(yaw*RAD)];
    const w=Math.sqrt(Math.max(0,(1+nose[1])/2)),tilt=w<1e-6?[0,1,0,0]:[w,nose[2]/(2*w),0,-nose[0]/(2*w)];
    return unit(multiply(tilt,turn(0,1,0,roll)));
  }
  function approach(from,to,amount){
    const sign=dot(from,to)+from[3]*to[3]<0?-1:1;
    return unit(from.map((n,i)=>n+(sign*to[i]-n)*amount));
  }

  const SIDES=20,LIGHT='#c3c8ce',DARK='#59606a',FIN='#6d7580',MARK='#d9925a';
  // Radius along the body from the nose tip to the nozzle, and the colour of the part below each step.
  const PROFILE=[[1,0,LIGHT],[.94,.03,LIGHT],[.84,.058,LIGHT],[.7,.082,LIGHT],[.52,.097,LIGHT],[.34,.1,LIGHT],[-.3,.1,DARK],[-1,.1,DARK]];
  const FACES=(()=>{
    const faces=[],ring=(radius,y,k)=>[radius*Math.cos(k*2*Math.PI/SIDES),y,radius*Math.sin(k*2*Math.PI/SIDES)];
    const add=(points,color,twoSided=false)=>{
      const a=points[0],b=points[1],c=points.at(-1);
      faces.push({points,color,twoSided,normal:unit(cross(b.map((n,i)=>n-a[i]),c.map((n,i)=>n-a[i])))});
    };
    for(let step=1;step<PROFILE.length;step++){
      const [y0,r0,color]=PROFILE[step-1],[y1,r1]=PROFILE[step];
      for(let k=0;k<SIDES;k++) add(r0?[ring(r0,y0,k),ring(r0,y0,k+1),ring(r1,y1,k+1),ring(r1,y1,k)]:[ring(r1,y1,k),[0,y0,0],ring(r1,y1,k+1)],color);
    }
    add(Array.from({length:SIDES},(_,k)=>ring(.1,-1,k)),'#2f343b');
    for(let k=0;k<4;k++){
      const c=Math.round(Math.cos(k*Math.PI/2)),s=Math.round(Math.sin(k*Math.PI/2));
      add([[.1,-.62],[.27,-.84],[.27,-1],[.1,-.97]].map(([r,y])=>[r*c,y,r*s]),k?FIN:MARK,true);
    }
    return faces;
  })();
  const SUN=unit([-.75,.55,-.25]);
  const shade=(color,light)=>'rgb('+[1,3,5].map(i=>Math.round(Math.min(255,parseInt(color.slice(i,i+2),16)*light))).join(',')+')';

  const eye=(()=>{
    const yaw=EYE.yawDeg*RAD,pitch=EYE.pitchDeg*RAD,out=[Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch)];
    const forward=out.map(n=>-n),right=unit(cross(forward,[0,1,0]));
    return {out,right,up:cross(right,forward)};
  })();
  function projector(width,height){
    const scale=Math.min(width/2.3,height/(2*HALF_HEIGHT))*EYE.distance,x0=width/2,y0=height/2-RAISE*scale/EYE.distance;
    return v=>{const depth=EYE.distance-dot(v,eye.out);return [x0+dot(v,eye.right)*scale/depth,y0-dot(v,eye.up)*scale/depth,depth];};
  }
  // Visible faces from back to front.
  function visibleFaces(quaternion){
    const result=[];
    for(const face of FACES){
      const points=face.points.map(point=>rotate(quaternion,point)),normal=rotate(quaternion,face.normal);
      const middle=[0,1,2].map(i=>points.reduce((sum,point)=>sum+point[i],0)/points.length);
      const facing=dot(normal,eye.out.map((n,i)=>n*EYE.distance-middle[i]));
      if(facing<=0 && !face.twoSided) continue;
      const light=dot(facing<0?normal.map(n=>-n):normal,SUN);
      result.push({points,color:shade(face.color,.62+.5*Math.max(0,light)),depth:dot(middle,eye.out)});
    }
    return result.sort((a,b)=>a.depth-b.depth);
  }

  function create(canvas){
    const context=canvas.getContext('2d');
    let target=null,current=null,faded=false,frame=0,last=0,width=0,height=0,ratio=1;
    // Follows the size of the panel; true when the picture has to be drawn again for it.
    function measure(){
      const nextRatio=Math.max(1,Math.min(2,root.devicePixelRatio||1)),nextWidth=canvas.clientWidth,nextHeight=canvas.clientHeight;
      if(nextWidth===width && nextHeight===height && nextRatio===ratio) return false;
      width=nextWidth;height=nextHeight;ratio=nextRatio;
      canvas.width=Math.round(width*ratio);canvas.height=Math.round(height*ratio);
      return true;
    }
    function line(project,points,color,dash=[]){
      context.beginPath();
      points.forEach((point,index)=>{const [x,y]=project(point);index?context.lineTo(x,y):context.moveTo(x,y);});
      context.strokeStyle=color;context.lineWidth=1;context.setLineDash(dash);context.stroke();context.setLineDash([]);
    }
    function paint(){
      if(!context || width<20 || height<20) return;
      const project=projector(width,height);
      context.setTransform(ratio,0,0,ratio,0,0);context.clearRect(0,0,width,height);context.globalAlpha=1;
      // Level ground below and a vertical line to compare the tilt with.
      for(const radius of [.4,.8]) line(project,Array.from({length:49},(_,k)=>[radius*Math.cos(k*Math.PI/24),-1.08,radius*Math.sin(k*Math.PI/24)]),'rgba(220,228,235,.16)');
      line(project,[[-.8,-1.08,0],[.8,-1.08,0]],'rgba(220,228,235,.1)');line(project,[[0,-1.08,-.8],[0,-1.08,.8]],'rgba(220,228,235,.1)');
      line(project,[[0,-1.08,0],[0,1.14,0]],'rgba(220,228,235,.34)',[3,4]);
      if(!current) return;
      context.globalAlpha=faded?.35:1;context.lineJoin='round';context.lineWidth=.7;
      for(const face of visibleFaces(current)){
        context.beginPath();
        face.points.forEach((point,index)=>{const [x,y]=project(point);index?context.lineTo(x,y):context.moveTo(x,y);});
        context.closePath();context.fillStyle=context.strokeStyle=face.color;context.fill();context.stroke();
      }
      context.globalAlpha=1;
    }
    const arrived=()=>Math.abs(dot(current,target)+current[3]*target[3])>1-1e-7;
    // Samples come a few times a second; the turn between two of them is smoothed, at 30 pictures a second at most.
    function step(now){
      frame=0;
      if(!target || !current) return;
      const elapsed=now-last;
      if(elapsed>=30){
        last=now;
        const done=arrived();
        current=done?target:approach(current,target,1-Math.exp(-Math.min(elapsed,200)/90));
        paint();
        if(done) return;
      }
      frame=root.requestAnimationFrame(step);
    }
    measure();paint();
    return {
      // angles: roll, pitch and yaw in degrees, null when unknown. elevation: pitch is the angle above the horizon.
      update(angles,{elevation=false,stale=false}={}){
        const resized=measure(),dimmed=faded;
        const known=Array.isArray(angles) && angles.length===3 && angles.every(angle=>typeof angle==='number' && Number.isFinite(angle));
        target=known?pose(angles,elevation):null;faded=stale;
        // The first picture, and every one of a lost connection, jumps to its place.
        if(!target || !current || stale){current=target;paint();return;}
        if(resized || dimmed) paint();
        if(!frame && !arrived()){last=root.performance.now()-30;frame=root.requestAnimationFrame(step);}
      },
      fade(){if(faded && current===target) return;faded=true;current=target;paint();},
      redraw(){measure();paint();},
      dispose(){if(frame) root.cancelAnimationFrame(frame);frame=0;target=current=null;}
    };
  }
  (root.Flash7=root.Flash7||{}).attitudeView={create,pose};
  if(typeof module==='object' && module.exports) module.exports={create,pose,rotate,visibleFaces,projector,eye};
})(typeof window!=='undefined'?window:globalThis);
