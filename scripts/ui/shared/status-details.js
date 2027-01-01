/* Details behind the status bar of the 3D view: signal, battery, board temperature, storage and ARM. Each opens in
 * the split-screen card's place with its current value, the last minutes as a chart and what the numbers mean.
 * The card has no backdrop, so ABORT and the 3D view stay usable. Values the board does not send are never invented. */
const STATUS_TREND=Object.freeze({everyMs:500,keepMs:300000,minWindowMs:60000,gapMs:2500});
const statusTrend={source:"",samples:[],connectedAt:0,storage:null,flags:{}};
const statusDetail={kind:"",timer:0,hover:null};
const STATUS_DETAILS=Object.freeze({
  link:{title:"수신 상태",icon:"link",key:"rate",chart:"초당 수신 횟수",unit:" Hz",digits:0,from:0,span:10},
  battery:{title:"배터리",icon:"battery",key:"volts",chart:"전압",unit:" V",digits:2,span:.2},
  temp:{title:"보드 온도",icon:"temp",key:"temp",chart:"온도",unit:"°C",digits:1,span:10,limits:[[60,"주의"],[75,"위험"]]},
  storage:{title:"저장공간",icon:"storage",key:"storage",unit:"%",digits:1},
  arm:{title:"ARM",icon:"lock",key:"arm",chart:"켜짐 기록"}
});

function getStatusSource(stage){
  if(isReplayDataSourceActive || isReplayScreenActive) return "replay:"+stage;
  return (simEnabled?"sim:":"live:")+stage;
}
// Called with every status bar update. NaN marks a value that is not there; the chart leaves a gap.
function recordStatusTrend(values,now=Date.now()){
  const source=getStatusSource(values.stage),last=statusTrend.samples.at(-1);
  if(statusTrend.source!==source || (last && now<last.t)) Object.assign(statusTrend,{source,samples:[],connectedAt:0});
  if(values.connected) statusTrend.connectedAt=now;
  statusTrend.storage=values.storageInfo;statusTrend.flags=values.flags;
  const {connected,rate,volts,pct,temp,storage,arm}=values,sample={t:now,connected,rate,volts,pct,temp,storage,arm},previous=statusTrend.samples.at(-1);
  if(previous && now-previous.t<STATUS_TREND.everyMs) statusTrend.samples[statusTrend.samples.length-1]={...sample,t:previous.t};
  else statusTrend.samples.push(sample);
  while(statusTrend.samples.length && now-statusTrend.samples[0].t>STATUS_TREND.keepMs) statusTrend.samples.shift();
}
function getStatusTrendStats(samples,key){
  const values=samples.map(sample=>sample[key]).filter(Number.isFinite);
  if(!values.length) return null;
  return {last:values.at(-1),min:Math.min(...values),max:Math.max(...values),average:values.reduce((sum,value)=>sum+value,0)/values.length};
}
// Two or three round grid values that enclose the data. from fixes the lower end, span keeps noise from filling the plot.
function getStatusChartScale(stats,{from,span}){
  let low=from ?? stats.min,high=stats.max;
  if(high-low<span){const middle=(high+low)/2;low=from ?? middle-span/2;high=low+span;}
  const raw=(high-low)/2,power=10**Math.floor(Math.log10(raw)),step=[1,2,2.5,5,10].map(n=>n*power).find(n=>n>=raw*.999);
  const start=Math.floor(low/step+1e-6)*step,ticks=[start];
  while(ticks.at(-1)<high-step*1e-6) ticks.push(start+ticks.length*step);
  return {low:start,high:ticks.at(-1),ticks};
}
function getStatusChartWindow(samples,now){
  return Math.max(STATUS_TREND.minWindowMs,samples.length?Math.min(STATUS_TREND.keepMs,now-samples[0].t):0);
}
// Connected runs of samples; missing values and pauses break the line.
function getStatusChartRuns(samples,key){
  const runs=[];let run=null,previous=0;
  for(const sample of samples){
    if(!Number.isFinite(sample[key])){run=null;continue;}
    if(!run || sample.t-previous>STATUS_TREND.gapMs) runs.push(run=[]);
    run.push(sample);previous=sample.t;
  }
  return runs;
}
function formatStatusAgo(ms){
  const seconds=Math.max(0,Math.round(ms/1000));
  return seconds<60?seconds+"초 전":Math.floor(seconds/60)+"분"+(seconds%60?" "+seconds%60+"초":"")+" 전";
}

// What the card says for one kind: headline, one plain sentence, rows.
function describeStatusDetail(kind,now=Date.now()){
  const spec=STATUS_DETAILS[kind],samples=statusTrend.samples,last=samples.at(-1) || {},stats=getStatusTrendStats(samples,spec.key),flags=statusTrend.flags || {};
  const show=value=>Number.isFinite(value)?value.toFixed(spec.digits)+spec.unit:"--",connected=!!last.connected,rows=[];
  const range=()=>{if(stats) rows.push(["평균",show(stats.average)],["최저",show(stats.min)],["최고",show(stats.max)]);};
  const waiting=connected?"":"보드와 연결되면 표시됩니다.";
  let value=show(last[spec.key]),text="",tone="";
  if(kind==="link"){
    if(connected) text="보드에서 데이터를 받고 있습니다.";
    else{text=statusTrend.connectedAt?"데이터가 끊겼습니다. 전원과 안테나를 확인하세요.":"아직 받은 데이터가 없습니다.";tone=statusTrend.connectedAt?"bad":"";}
    rows.push(["연결 방식",flags.route || "--"]);range();
    if(Number.isFinite(flags.rssi)) rows.push(["신호 세기",Math.round(flags.rssi)+" dBm"]);
    if(Number.isFinite(flags.loss)) rows.push(["손실",flags.loss.toFixed(1)+"%"]);
    if(!connected && statusTrend.connectedAt) rows.push(["마지막 수신",formatStatusAgo(now-statusTrend.connectedAt)]);
  }else if(kind==="battery"){
    const known=Number.isFinite(last.volts) || Number.isFinite(last.pct);
    if(!Number.isFinite(last.volts) && Number.isFinite(last.pct)) value=Math.round(last.pct)+"%";
    if(!known) text=waiting || "이 보드는 배터리 전압을 보내지 않습니다.";
    else if(last.pct<20){text="배터리가 거의 없습니다. 충전하거나 교체하세요.";tone="bad";}
    else if(last.pct<40){text="배터리가 얼마 남지 않았습니다.";tone="warn";}
    else text="배터리가 충분합니다.";
    if(Number.isFinite(last.pct)) rows.push(["잔량",Math.round(last.pct)+"%"]);
    range();
  }else if(kind==="temp"){
    if(!Number.isFinite(last.temp)) text=waiting || "이 보드는 온도를 보내지 않습니다.";
    else if(last.temp>=75){text="너무 뜨겁습니다. 전원을 끄고 식히세요.";tone="bad";}
    else if(last.temp>=60){text="온도가 높습니다. 햇빛을 가리고 바람이 통하게 하세요.";tone="warn";}
    else text="정상 온도입니다.";
    range();
    if(stats) rows.push(["기준","60°C 주의 · 75°C 위험"]);
  }else if(kind==="storage"){
    const info=statusTrend.storage || {},capacity=Number(info.capacity_bytes)||0,used=Number(info.used_bytes)||0,records=Number(info.record_count ?? info.records);
    if(!Number.isFinite(last.storage)) text=waiting || "저장공간 정보를 아직 받지 못했습니다.";
    else if(last.storage>=90){text="거의 찼습니다. 기록을 내려받고 비우세요.";tone="warn";}
    else text="기록할 공간이 충분합니다.";
    // The simulator has no memory chip, only a percentage.
    if(capacity>1) rows.push(["사용",formatBytesCompact(used)],["남음",formatBytesCompact(Math.max(0,capacity-used))],["전체",formatBytesCompact(capacity)]);
    if(capacity>1 && Number.isFinite(records)) rows.push(["기록 수",records.toLocaleString()+"개"]);
  }else{
    const on=last.arm===1,known=Number.isFinite(last.arm);
    value=flags.armText || "--";
    if(on) text="ARM 스위치가 켜져 있습니다.";
    else if(flags.armLock) text=known?"ARM 스위치는 꺼져 있지만 ARM 잠금이 켜져 있습니다.":"ARM 잠금이 켜져 있습니다. 스위치 상태는 알 수 없습니다.";
    else if(flags.armOn) text="ARM 스위치는 꺼져 있지만 보드는 ARM을 켜짐으로 보고 있습니다.";
    else text=known?"ARM 스위치가 꺼져 있습니다.":waiting || "ARM 상태를 아직 받지 못했습니다.";
    if(on || flags.armOn){text+=" 기체에 가까이 가지 마세요.";tone="warn";}
    // The switch is unknown while the lock hides it, which is not a change of the switch.
    const before=known?samples.findLastIndex(sample=>Number.isFinite(sample.arm) && sample.arm!==last.arm):-1;
    if(before>=0) rows.push([on?"켜진 시각":"꺼진 시각",formatStatusAgo(now-samples.slice(before).find(sample=>sample.arm===last.arm).t)]);
    if(flags.armLock!=null) rows.push(["ARM 잠금",flags.armLock?"켜짐":"꺼짐"]);
    if(flags.igniter!=null) rows.push(["이그나이터",flags.igniter?"연결됨":"연결 안 됨"]);
    if(flags.safety!=null) rows.push(["안전 모드",flags.safety?"켜짐":"꺼짐"]);
    if(flags.lockout!=null) rows.push(["제어 잠금",flags.lockout?"잠김":"없음"]);
  }
  if(statusTrend.source.startsWith("sim")) rows.push(["데이터","시뮬레이션 값"]);
  return {value,text,tone,rows,stats};
}

function createStatusSvg(name,attributes,text){
  const node=document.createElementNS("http://www.w3.org/2000/svg",name);
  for(const [key,value] of Object.entries(attributes)) node.setAttribute(key,value);
  if(text!=null) node.textContent=text;
  return node;
}
const STATUS_PLOT=Object.freeze({width:316,height:132,left:0,right:40,top:8,bottom:20});
function drawStatusChart(card,kind,now){
  const spec=STATUS_DETAILS[kind],figure=card.querySelector(".status-detail-chart"),svg=figure.querySelector("svg"),samples=statusTrend.samples;
  const stats=getStatusTrendStats(samples,spec.key),P=STATUS_PLOT,meter=kind==="storage";
  figure.hidden=!stats;
  if(!stats) return;
  svg.replaceChildren();
  const height=meter?10:kind==="arm"?44:P.height,right=kind==="arm"||meter?0:P.right,plotRight=P.width-right,add=(name,attributes,text)=>svg.append(createStatusSvg(name,attributes,text));
  svg.setAttribute("viewBox",`0 0 ${P.width} ${height}`);
  figure.querySelector("figcaption").hidden=meter;
  if(meter){
    add("rect",{class:"track",x:0,y:1,width:P.width,height:8,rx:4});
    if(stats.last>0) add("rect",{class:"fill"+(stats.last>=90?" is-warn":""),x:0,y:1,width:Math.max(8,P.width*Math.min(1,stats.last/100)),height:8,rx:4});
    svg.setAttribute("aria-label",`저장공간 ${stats.last.toFixed(1)}% 사용`);
    return;
  }
  const span=getStatusChartWindow(samples,now),x=t=>plotRight-(now-t)/span*(plotRight-P.left),bottom=height-P.bottom,runs=getStatusChartRuns(samples,spec.key);
  figure.querySelector(".status-detail-chart-name").textContent=spec.chart;
  add("text",{class:"tick",x:P.left,y:height-4},formatStatusAgo(span));add("text",{class:"tick",x:plotRight,y:height-4,"text-anchor":"end"},"지금");
  let y=null;
  if(kind==="arm"){
    add("rect",{class:"track",x:P.left,y:6,width:plotRight-P.left,height:12,rx:3});
    for(const run of runs) for(let i=0;i<run.length;i++){
      if(run[i].arm!==1) continue;
      let end=i;while(run[end+1]?.arm===1) end++;
      const from=x(run[i].t),to=run[end+1]?x(run[end+1].t):Math.min(plotRight,x(run[end].t+STATUS_TREND.everyMs));
      add("rect",{class:"fill is-warn",x:from.toFixed(1),y:6,width:Math.max(2,to-from).toFixed(1),height:12,rx:3});i=end;
    }
  }else{
    const scale=getStatusChartScale(stats,spec),digits=Math.max(0,Math.min(3,Math.ceil(-Math.log10(scale.ticks[1]-scale.ticks[0])+(String(+(scale.ticks[1]-scale.ticks[0]).toPrecision(2)).includes("25")?1:0))));
    y=value=>bottom-(value-scale.low)/(scale.high-scale.low)*(bottom-P.top);
    for(const tick of scale.ticks){
      add("line",{class:"grid",x1:P.left,x2:plotRight,y1:y(tick),y2:y(tick)});
      add("text",{class:"tick",x:P.width,y:y(tick)+3.5,"text-anchor":"end"},tick.toFixed(digits));
    }
    for(const [limit,name] of spec.limits || []) if(limit>scale.low && limit<scale.high){
      add("line",{class:"limit",x1:P.left,x2:plotRight,y1:y(limit),y2:y(limit)});add("text",{class:"tick",x:P.left,y:y(limit)-4},`${name} ${limit}${spec.unit}`);
    }
    for(const run of runs) add("path",{class:"line",d:run.map((sample,i)=>(i?"L":"M")+x(sample.t).toFixed(1)+" "+y(sample[spec.key]).toFixed(1)).join("")+(run.length===1?"h.1":"")});
    const latest=runs.at(-1)?.at(-1);
    if(latest && now-latest.t<STATUS_TREND.gapMs) add("circle",{class:"dot",cx:x(latest.t),cy:y(latest[spec.key]),r:4});
  }
  svg.setAttribute("aria-label",kind==="arm"?`최근 ${formatStatusAgo(span)}부터의 ARM 기록`:`${spec.chart}, 최저 ${stats.min.toFixed(spec.digits)}, 최고 ${stats.max.toFixed(spec.digits)}${spec.unit}`);
  // Reading a point: the nearest sample to the pointer.
  const readout=figure.querySelector(".status-detail-chart-value");
  readout.textContent="";
  if(statusDetail.hover==null) return;
  const at=now-(plotRight-statusDetail.hover)/(plotRight-P.left)*span;
  let near=null;for(const run of runs) for(const sample of run) if(!near || Math.abs(sample.t-at)<Math.abs(near.t-at)) near=sample;
  if(!near || Math.abs(near.t-at)>Math.max(STATUS_TREND.gapMs,span/40)) return;
  add("line",{class:"cursor",x1:x(near.t),x2:x(near.t),y1:kind==="arm"?2:P.top,y2:kind==="arm"?22:bottom});
  if(y) add("circle",{class:"dot",cx:x(near.t),cy:y(near[spec.key]),r:4});
  readout.textContent=(kind==="arm"?(near.arm?"ON":"OFF"):near[spec.key].toFixed(spec.digits)+spec.unit)+" · "+formatStatusAgo(now-near.t);
}
function renderStatusDetail(now=Date.now()){
  const card=document.getElementById("statusDetailCard"),kind=statusDetail.kind;
  if(!card || !kind) return;
  // The card belongs to the status bar; another page has its own.
  if(!document.body.classList.contains("flight-dashboard-view-active")){hideStatusDetail();return;}
  const {value,text,tone,rows}=describeStatusDetail(kind,now),set=(node,next)=>{if(node.textContent!==next) node.textContent=next;};
  set(card.querySelector("h2"),STATUS_DETAILS[kind].title);
  const big=card.querySelector(".status-detail-value");set(big,value);
  const note=card.querySelector(".status-detail-text");set(note,text);note.dataset.tone=tone;
  const list=card.querySelector("dl"),signature=rows.map(row=>row[0]).join("|");
  if(list.dataset.rows!==signature){
    list.dataset.rows=signature;
    list.replaceChildren(...rows.map(([name])=>{const row=document.createElement("div"),term=document.createElement("dt"),data=document.createElement("dd");term.textContent=name;row.append(term,data);return row;}));
  }
  list.querySelectorAll("dd").forEach((node,i)=>set(node,rows[i][1]));
  card.querySelector('[data-status-action="storage"]').hidden=kind!=="storage";
  drawStatusChart(card,kind,now);
}
function syncStatusDetailTriggers(){
  document.querySelectorAll("[data-status-detail]").forEach(item=>item.setAttribute("aria-expanded",String(item.dataset.statusDetail===statusDetail.kind)));
}
function showStatusDetail(kind){
  const card=document.getElementById("statusDetailCard");
  if(!card || !STATUS_DETAILS[kind]) return;
  if(statusDetail.kind===kind){hideStatusDetail();return;}
  // A docked tool shares this place.
  if(hasControlCenterSurface() && !dismissAllControlCenterSurfaces()) return;
  statusDetail.kind=kind;statusDetail.hover=null;
  setSideModalIcon(card,STATUS_DETAILS[kind].icon);
  card.classList.remove("hidden");document.body.classList.add("status-detail-open");
  clearInterval(statusDetail.timer);statusDetail.timer=setInterval(renderStatusDetail,STATUS_TREND.everyMs,undefined);
  renderStatusDetail();syncStatusDetailTriggers();placeNotificationRail();
}
function hideStatusDetail(){
  const card=document.getElementById("statusDetailCard");
  if(!card || !statusDetail.kind) return;
  clearInterval(statusDetail.timer);statusDetail.kind="";
  card.classList.add("hidden");document.body.classList.remove("status-detail-open");
  syncStatusDetailTriggers();placeNotificationRail();
}
function mountStatusDetails(){
  const card=document.getElementById("statusDetailCard");
  if(!card) return;
  const scope=window.Flash7.createScope("status-details");
  window.Flash7.appScope.add(()=>scope.dispose());
  document.querySelectorAll("[data-status-detail]").forEach(item=>{
    scope.listen(item,"click",()=>showStatusDetail(item.dataset.statusDetail));
    scope.listen(item,"keydown",event=>{
      if(event.key!=="Enter" && event.key!==" ") return;
      event.preventDefault();showStatusDetail(item.dataset.statusDetail);
    });
  });
  card.querySelector('[data-status-action="close"]').addEventListener("click",hideStatusDetail);
  card.querySelector('[data-status-action="storage"]').addEventListener("click",event=>{event.stopPropagation();hideStatusDetail();void showDataListOverlay();});
  const svg=card.querySelector("svg.status-detail-plot");
  svg.addEventListener("pointermove",event=>{const box=svg.getBoundingClientRect();statusDetail.hover=(event.clientX-box.left)/Math.max(1,box.width)*STATUS_PLOT.width;renderStatusDetail();});
  svg.addEventListener("pointerleave",()=>{statusDetail.hover=null;renderStatusDetail();});
  scope.listen(document,"keydown",event=>{if(event.key==="Escape") hideStatusDetail();});
}
