const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
let now=0,timers=[],motions=[],animated=true;const history=[];
class Node{constructor(){this.children=[];this.dataset={};this.style={};this.listeners={};this.className='';this.textContent='';}
 append(...nodes){for(const node of nodes){node.remove();node.parent=this;this.children.push(node);}} remove(){if(this.parent){this.parent.children=this.parent.children.filter(node=>node!==this);this.parent=null;}}
 setAttribute(name,value){this[name]=value;} addEventListener(type,run){this.listeners[type]=run;} getBoundingClientRect(){return {top:0,bottom:0,height:0};}
 animate(){const motion={cancel(){motion.cancelled=true;}};motions.push(motion);return motion;}}
const toasts=new Node(),critical=new Node(),el={toastContainer:toasts,criticalAlertStack:critical};
const c=vm.createContext({el,document:{createElement:()=>new Node(),createElementNS:()=>new Node(),querySelectorAll:()=>[...critical.children,...toasts.children],getElementById:()=>null},window:{matchMedia:()=>({matches:!animated})},Date:{now:()=>now},
 setTimeout:(run,ms)=>{const timer={run,at:now+ms};timers.push(timer);return timer;},clearTimeout:timer=>{timers=timers.filter(item=>item!==timer);},
 normalizeToastType:type=>({notice:'info',warning:'warn',critical:'error'})[type]||type,recordAlarmHistory:(...args)=>history.push(args)});
vm.runInContext(fs.readFileSync('scripts/ui/shared/notifications.js','utf8'),c);
const finish=()=>{for(const motion of motions.splice(0))if(!motion.cancelled)motion.onfinish?.();},pass=ms=>{const end=now+ms;for(;;){const next=timers.filter(t=>t.at<=end).sort((a,b)=>a.at-b.at)[0];if(!next)break;now=next.at;timers=timers.filter(t=>t!==next);next.run();finish();}now=end;finish();};
const texts=box=>box.children.map(card=>card._parts.title.textContent),show=(text,type='info',opts)=>c.showToast(text,type,opts);

// Newer notices go below; the card already on screen keeps its place. Only the oldest gives way beyond three.
show('a');const first=toasts.children[0];show('b');show('c');assert.deepEqual(texts(toasts),['a','b','c']);assert.equal(toasts.children[0],first);
show('d');assert.ok(first._leaving,'the oldest fades before the others move');assert.equal(toasts.children.length,4);finish();assert.deepEqual(texts(toasts),['b','c','d']);pass(9000);assert.equal(toasts.children.length,0);
// A repeated key updates the same card and restarts its time, also while the card is fading out.
show('one','info',{key:'k'});const card=toasts.children[0];pass(3000);show('two','warn',{key:'k'});assert.equal(toasts.children.length,1);assert.equal(toasts.children[0],card);assert.match(card.className,/tone-warn/);pass(4000);assert.equal(toasts.children[0],card,'the update is not removed by the first timer');
c.dismissNotice(card);show('three','warn',{key:'k'});finish();assert.equal(toasts.children[0],card,'a repeat rescues a fading card');pass(4900);assert.deepEqual(texts(toasts),['three']);pass(200);assert.equal(toasts.children.length,0);
show('same');show('same');assert.equal(toasts.children.length,1,'the same message is not stacked');
// Reading: the timer stops while the pointer rests on the card.
const read=toasts.children[0];read.listeners.pointerenter();pass(20000);assert.equal(toasts.children[0],read);read.listeners.pointerleave();pass(3600);assert.equal(toasts.children.length,0);
// Alarms: a condition that clears at once stays readable; sticky warnings are never evicted.
show('low','warning',{key:'alarm-x',sticky:true,duration:7000});c.dismissToastByKey('alarm-x');pass(2400);assert.equal(toasts.children.length,1);pass(200);assert.equal(toasts.children.length,0);
show('keep','warning',{key:'s',sticky:true,duration:7000});for(const text of ['1','2','3','4'])show(text);finish();assert.deepEqual(texts(toasts),['keep','2','3','4']);c.dismissTransientNotices();finish();assert.deepEqual(texts(toasts),['keep']);
// Critical alarms stay until cleared, count repeats and offer no close button.
show('fire','critical',{key:'alarm-f'});show('fire','critical',{key:'alarm-f'});const alarm=critical.children[0];assert.equal(critical.children.length,1);assert.equal(alarm._parts.count.textContent,'×2');assert.equal(alarm.listeners.click,undefined,'a critical alarm cannot be clicked away');pass(60000);assert.equal(critical.children[0],alarm);
c.dismissToastByKey('alarm-f');pass(10);assert.equal(critical.children.length,0);animated=false;show('still');c.dismissNotice(toasts.children[0]);assert.equal(toasts.children.length,0,'reduced motion removes at once');
assert.equal(history.length,18);
// Text: "title\nbody", a click puts a normal card away, and failure codes never reach the user.
animated=false;show('USB로 연결하지 못했습니다\n케이블을 확인하세요.','error');const plain=toasts.children[0];assert.equal(plain._parts.title.textContent,'USB로 연결하지 못했습니다');assert.equal(plain._parts.text.textContent,'케이블을 확인하세요.');assert.deepEqual([...history.at(-1)].slice(0,3),['케이블을 확인하세요.','error','USB로 연결하지 못했습니다']);
assert.ok(plain._parts.path.d.length>20);const icons=vm.runInContext('Object.keys(NOTICE_ICONS)',c);assert.deepEqual([...icons].sort(),['error','ignite','info','success','warn']);plain.listeners.click();assert.equal(toasts.children.length,0);show('본문','info',{title:'직접 정한 제목'});assert.equal(toasts.children[0]._parts.title.textContent,'직접 정한 제목');
// A lockout ends with a restart of the board: the notice names the way to the button of this screen, but never while the rocket is in the air.
{const shell=fs.readFileSync('scripts/flash7-shell.js','utf8'),pick=name=>shell.match(new RegExp('^    function '+name+'\\([\\s\\S]*?^    \\}\\n','m'))[0];
 Object.assign(c,{currentLang:'ko',leftPad:false,desktop:true,flightRecord:{landed:false},hasRocketLeftPad:()=>c.leftPad,isDesktopLayout:()=>c.desktop});
 vm.runInContext(fs.readFileSync('scripts/flash7-i18n.js','utf8')+';var I18N=window.FLASH7_I18N;'+pick('lockoutRestartAdvice')+pick('t'),c);
 const notice=(set={},key='lockoutCmdDenied')=>{Object.assign(c,{leftPad:false,desktop:true,currentLang:'ko',flightRecord:{landed:false}},set);return c.t(key,{name:'CH2'}).split('\n').pop();};
 assert.equal(notice(),'CH2 출력 이상입니다. 보드를 재시작하세요(제어 센터 → 장치 → 재부팅).');assert.match(notice({desktop:false}),/제어 센터 → 기체 제어 → 재부팅/);assert.match(notice({currentLang:'en'}),/^CH2 output fault\. Restart the board \(/);
 assert.equal(notice({leftPad:true}),'CH2 출력 이상입니다. 착지한 뒤 보드를 재시작하세요.');assert.match(notice({leftPad:true,flightRecord:{landed:true}}),/재부팅\)\.$/);
 for(const key of ['alarmRelayLockout','lockoutDetectedToastShort','lockoutNoControl','lockoutControlDenied','lockoutAbortDenied','lockoutModalNote'])for(const currentLang of ['ko','en'])assert.match(notice({currentLang},key),/재부팅\)\.$/,key);
 notice();assert.match(c.noticeReason('LOCKOUT'),/재부팅\)\.$/);
 const centre=fs.readFileSync('ui/shared/control-center.html','utf8');for(const label of ['>장치</button>','<strong>기체 제어</strong>','<span>재부팅</span>'])assert.ok(centre.includes(label),'the notices name '+label);}
for(const code of ['','NO_CONFIRM','SERIAL_WRITE_FAIL','SERIAL_DISCONNECTED','SERIAL_TX_DISABLED','SERIAL_CHUNK_MISMATCH','HTTP_TIMEOUT','LOCKOUT','SAFETY_MODE','UNKNOWN',undefined])assert.doesNotMatch(c.noticeReason(code),/[A-Z]{3,}_|UNKNOWN/,String(code));
assert.match(c.noticeReason('HTTP 500'),/\(HTTP 500\)$/);assert.equal(c.noticeReason('시트에 데이터가 없습니다.'),'시트에 데이터가 없습니다.');
// Every notice in the source: a short title without a full stop, no raw reason glued to it.
const files=[...fs.readdirSync('scripts').filter(name=>/^flash7-.*\.js$/.test(name)).map(name=>'scripts/'+name),...['desktop','mobile','shared'].flatMap(dir=>fs.readdirSync('scripts/ui/'+dir).filter(name=>name.endsWith('.js')).map(name=>`scripts/ui/${dir}/${name}`))],titles=[];
for(const file of files){const source=fs.readFileSync(file,'utf8');for(const match of source.matchAll(/(?<!function )showToast\(/g)){const call=source.slice(match.index,match.index+420).split(/\n\s*\}?\);|\}\);|"\);/)[0];
  assert.doesNotMatch(call,/: " \+ (reason|msg|String)|실패: "/,file+': '+call.slice(0,80));for(const text of call.match(/"[^"\n]*[가-힣][^"\n]*"/g)||[]){const title=text.slice(1,-1).split('\\n')[0];if(text.includes('\\n')||/니다"$/.test(text))titles.push([file,title]);}}}
const i18n=fs.readFileSync('scripts/flash7-i18n.js','utf8');for(const [,key,text]of i18n.matchAll(/^\s+(\w+Toast\w*|alarm(?:Ws|Data|Rx|Gps|Relay|Replay|Internal)\w*|lockout\w*Den\w*):"([^"]*)"/gm))if(!/^settings/.test(key))titles.push([key,text.split('\\n')[0]]);
assert.ok(titles.length>200);for(const [where,title]of titles){assert.doesNotMatch(title,/[.]$/,where+': '+title);assert.ok(title.length<=48,where+': '+title);}
// Every modal opens in the shared left card position unless it is docked or a full-page tool.
{const shell=fs.readFileSync('scripts/flash7-shell.js','utf8'),from=shell.indexOf('function setOverlayVisible'),to=shell.indexOf('function isDesktopWelcomeLayout');
 let docked=false,placed=0;const box=vm.createContext({mountWelcomeConnectionSurface:()=>false,mountControlCenterSurface:()=>docked,releaseControlCenterSurface(){},releaseWelcomeConnectionSurface(){},placeNotificationRail(){placed++;}});
 vm.runInContext(fs.readFileSync('scripts/ui/shared/side-modals.js','utf8')+shell.slice(from,to)+';globalThis.icons=SIDE_MODAL_ICONS;globalThis.paths=SIDE_MODAL_ICON_PATHS;',box);
 for(const name of Object.values(box.icons))assert.ok(box.paths[name],'missing icon '+name);
 for(const [,id] of fs.readFileSync('ui/shared/document.html','utf8').matchAll(/id="(\w+Overlay)"/g))assert.ok(box.icons[id] || ['missionOverlay','replayDataPickerOverlay','replaySeekOverlay','controlsOverlay'].includes(id),'no modal icon for '+id);
 const overlay=id=>{const names=new Set(['hidden']);return {id,names,style:{},setAttribute(){},classList:{add:n=>names.add(n),remove:n=>names.delete(n),contains:n=>names.has(n),toggle:(n,on)=>on?names.add(n):names.delete(n)}};};
 const side=overlay('confirmOverlay'),page=overlay('missionOverlay'),tool=overlay('hardwareServoOverlay');
 box.setOverlayVisible(side,true);box.setOverlayVisible(page,true);docked=true;box.setOverlayVisible(tool,true);
 assert.deepEqual([side,page,tool].map(o=>o.names.has('side-modal')),[true,false,false]);
 box.setOverlayVisible(side,false);assert.ok(!side.names.has('side-modal') && side.names.has('hidden'));assert.equal(placed,4);box.setOverlayVisible(side,false);assert.equal(placed,4,'closing a closed modal measures nothing');
 for(const f of fs.readdirSync('scripts').filter(f=>f.endsWith('.js'))){const text=fs.readFileSync('scripts/'+f,'utf8');for(const m of text.matchAll(/overlay\.style\.display = "flex";/g))assert.match(text.slice(m.index,m.index+200),/mountControlCenterSurface/,f+' opens a modal outside setOverlayVisible');}}
console.log('FLASH7 notifications: PASS (stable order, key updates, fading rescue, reading pause, minimum visible time, sticky and critical rules)');
