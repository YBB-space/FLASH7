const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const c=vm.createContext({console,Math,Date,isReplayDataSourceActive:false,isReplayScreenActive:false,simEnabled:false,formatBytesCompact:n=>n+' B'});
vm.runInContext(fs.readFileSync('scripts/ui/shared/status-details.js','utf8'),c);
const run=(code,args={})=>{Object.assign(c,args);return vm.runInContext(code,c);},plain=value=>JSON.parse(JSON.stringify(value));
const none={stage:1,connected:false,rate:NaN,volts:NaN,pct:NaN,temp:NaN,storage:NaN,arm:NaN,storageInfo:null,flags:{}};
let now=1e6;const record=(values,ms=500)=>{now+=ms;run('recordStatusTrend(values,now)',{values:{...none,...values},now});};
const card=kind=>plain(run('describeStatusDetail(kind,now)',{kind,now})),rows=kind=>Object.fromEntries(card(kind).rows);

// Nothing received: every card says so and shows no invented number.
record({});
for(const kind of ['link','battery','temp','storage','arm']){const d=card(kind);assert.ok(kind==='link'||d.value==='--',kind);assert.ok(d.text);assert.equal(d.stats,null);assert.equal(d.tone,'');}
// Connected to a board that sends neither voltage nor temperature.
record({connected:true,rate:50,arm:0});
assert.match(card('battery').text,/보내지 않습니다/);assert.match(card('temp').text,/보내지 않습니다/);assert.equal(card('battery').value,'--');
// Limits and tones.
for(const [values,kind,tone]of [[{pct:80,volts:4},'battery',''],[{pct:35,volts:3.7},'battery','warn'],[{pct:10,volts:3.4},'battery','bad'],[{temp:59},'temp',''],[{temp:60},'temp','warn'],[{temp:75},'temp','bad'],[{storage:89},'storage',''],[{storage:90},'storage','warn'],[{arm:1},'arm','warn'],[{arm:0},'arm','']]){
  record({connected:true,...values});assert.equal(card(kind).tone,tone,JSON.stringify(values));
}
record({connected:true,pct:42});assert.equal(card('battery').value,'42%','a percentage alone is shown as one');
record({connected:true,storage:50,storageInfo:{capacity_bytes:1000,used_bytes:500,record_count:7}});assert.deepEqual([rows('storage')['남음'],rows('storage')['기록 수']],['500 B','7개']);
// A lost link is told apart from one that never was.
record({connected:true,rate:40});record({},4000);assert.equal(card('link').tone,'bad');assert.equal(rows('link')['마지막 수신'],'4초 전');
// Another source starts its own record, and simulated values are named.
run('simEnabled=true');record({connected:true,rate:60,volts:4.1});assert.equal(run('statusTrend.samples.length'),1);assert.equal(rows('battery')['데이터'],'시뮬레이션 값');
// Fast updates share one sample; only the last five minutes are kept.
for(let i=0;i<20;i++)record({connected:true,rate:60,arm:0},50);assert.ok(run('statusTrend.samples.length')<=3);
for(let i=0;i<800;i++)record({connected:true,rate:60+i%5,arm:i<760?0:1});
assert.ok(run('statusTrend.samples.length')<=601);assert.equal(run('getStatusChartWindow(statusTrend.samples,now)',{now}),300000);assert.equal(rows('arm')['켜진 시각'],'20초 전');
// ARM: the switch and the lock are told apart, and every state in which ARM counts as on keeps its warning.
{
 const shell=fs.readFileSync('scripts/flash7-shell.js','utf8');vm.runInContext(shell.match(/^    function readArmDisplay\([\s\S]*?^    \}\n/m)[0],c);
 for(const [data,text,on,physical]of [[null,'--',false,null],[{},'--',false,null],[{sp:1,al:0,s:1},'ON',true,true],[{sp:0,al:0,s:0},'OFF',false,false],
  [{sp:1,al:1,s:1},'ON (LOCK ON)',true,true],[{sp:0,al:1,s:1},'OFF (LOCK ON)',true,false],[{sp:null,al:true,swOn:true},'-- (LOCK ON)',true,null],[{al:1,s:1},'-- (LOCK ON)',true,null],
  [{al:0,s:1},'ON',true,true],[{s:0},'OFF',false,false],[{sp:false,al:false,swOn:false},'OFF',false,false],[{sp:0,s:1},'OFF (BOARD ON)',true,false],[{physical_arm:1,s:0},'ON',true,true],[{sp:'x',s:1},'ON',true,true]]){
  const arm=plain(run('readArmDisplay(data)',{data}));assert.deepEqual([arm.text,arm.on,arm.physical],[text,on,physical],JSON.stringify(data));
  record({connected:true,arm:arm.physical==null?NaN:+arm.physical,flags:{armText:arm.text,armLock:arm.lock,armOn:arm.on}});const d=card('arm');
  assert.equal(d.value,text);assert.equal(d.tone,on?'warn':'');assert.equal(d.text.includes('기체에 가까이 가지 마세요.'),on,'whenever ARM is on, and only then: '+d.text);assert.equal(rows('arm')['ARM 잠금'],arm.lock==null?undefined:arm.lock?'켜짐':'꺼짐');
 }
 assert.match(shell,/setValue\("Arm", arm\.text, arm\.on \? "warn" : ""\)/);
 assert.match(fs.readFileSync('scripts/flash7-telemetry.js','utf8'),/sp:arm\.physical,\s+al:arm\.lock,/,'a directly connected board passes both');
 // The lock hides the switch for a while: that is not a change of the switch.
 const arms=(...values)=>{run('statusTrend.samples.length=0');for(const value of values)record({connected:true,arm:value},1000);return rows('arm');};
 assert.equal(arms(1,1,1,NaN,NaN,1,1)['켜진 시각'],undefined);
 assert.equal(arms(0,0,1,1,NaN,1)['켜진 시각'],'3초 전');
 assert.equal(arms(1,NaN,NaN,0,0)['꺼진 시각'],'1초 전');
}
// Gaps break the line instead of being bridged.
const runs=plain(run('getStatusChartRuns(list,"rate")',{list:[{t:0,rate:1},{t:500,rate:2},{t:1000,rate:null},{t:1500,rate:3},{t:9000,rate:4}]}));assert.deepEqual(runs.map(r=>r.length),[2,1,1]);
// The scale encloses the data with a few round values and does not magnify noise.
for(const [min,max,spec]of [[4.17,4.18,{span:.2}],[0,83,{from:0,span:10}],[52,65,{span:10}],[25,25,{span:10}],[3.1,8.4,{span:.2}],[-12,4,{span:10}],[0,0,{from:0,span:10}]]){
  const s=plain(run('getStatusChartScale(stats,spec)',{stats:{min,max},spec}));
  assert.ok(s.low<=min+1e-9&&s.high>=max-1e-9,`${min}..${max} in ${s.low}..${s.high}`);assert.ok(s.ticks.length>=2&&s.ticks.length<=5,s.ticks.join());assert.ok(s.high-s.low>=spec.span-1e-9);
}
// Every item of the status bar opens a card and can be reached with the keyboard.
const html=fs.readFileSync('ui/shared/document.html','utf8');
for(const kind of ['link','battery','temp','storage','arm']){const tag=html.match(new RegExp(`<[^>]*data-status-detail="${kind}"[^>]*>`))?.[0];assert.ok(tag&&/role="button"/.test(tag)&&/tabindex="0"/.test(tag)&&/aria-controls="statusDetailCard"/.test(tag),kind);}
console.log('FLASH7 status details: PASS (missing values, limits, lost link, source change, retention, gaps, scale and access)');
