/* Notification popups. A message is written as "title\nbody": what happened, then what to do about it.
 * The body is optional. A card keeps its place while others arrive; when one leaves, the rest slide
 * into the gap. The alarm rules and the notification history stay in flash7-views.js. */
const NOTICE_LIMIT=3,NOTICE_MIN_VISIBLE_MS=2500,NOTICE_MOTION=Object.freeze({enter:220,leave:150,move:240});

// One line icon per kind of notice (24 px grid). None of them is a cross, which would read as a close button.
const NOTICE_ICONS=Object.freeze({
  info:"M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v5M12 7.8v.1",
  success:"M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM8.2 12.3l2.6 2.6 5-5.4",
  warn:"M12 4 2.8 19.5h18.4zM12 10v4.5M12 17v.1",
  error:"M8.3 3h7.4L21 8.3v7.4L15.7 21H8.3L3 15.7V8.3zM12 7.8v5M12 16v.1",
  ignite:"M12 3c.6 3.4 5.5 5.6 5.5 10.8a5.5 5.5 0 0 1-11 0c0-2.2 1-3.7 2.2-4.9.3 1.5 1 2.3 1.9 2.7C10.3 8.5 10.5 5.5 12 3z"
});

function setNoticeIcon(path,tone){path.setAttribute("d",NOTICE_ICONS[tone==="critical"?"error":tone] || NOTICE_ICONS.info);}
function createNoticeIcon(className,tone){
  const icon=document.createElementNS("http://www.w3.org/2000/svg","svg"),path=document.createElementNS("http://www.w3.org/2000/svg","path");
  icon.setAttribute("viewBox","0 0 24 24");icon.setAttribute("class",className);icon.setAttribute("aria-hidden","true");icon.append(path);
  setNoticeIcon(path,tone);
  return icon;
}
function noticeMotionAllowed(){return !window.matchMedia?.("(prefers-reduced-motion:reduce)").matches;}
function getNoticeCards(){return Array.from(document.querySelectorAll(".notification-rail .notice-card"));}
// Run a layout change and let every card that moved glide from its old position.
function moveNotices(change){
  const before=new Map(getNoticeCards().map(card=>[card,card.getBoundingClientRect().top]));
  change();
  if(!noticeMotionAllowed()) return;
  for(const card of getNoticeCards()){
    if(!before.has(card)) continue;
    card._move?.cancel();
    const shift=before.get(card)-card.getBoundingClientRect().top;
    if(Math.abs(shift)>=1) card._move=card.animate([{transform:`translateY(${shift}px)`},{transform:"none"}],{duration:NOTICE_MOTION.move,easing:"cubic-bezier(.2,.7,.2,1)"});
  }
}
function createNoticeCard(container,key,timed){
  const card=document.createElement("article"),head=document.createElement("div"),title=document.createElement("span"),count=document.createElement("span"),text=document.createElement("div"),content=document.createElement("div");
  const icon=createNoticeIcon("notice-icon","info"),path=icon.children[0];
  head.className="notice-head";title.className="notice-title";count.className="notice-count";text.className="notice-text";count.hidden=true;
  content.className="notice-content";head.append(title,count);content.append(head,text);card.append(icon,content);card.dataset.key=key;
  card._parts={title,count,text,path};card._shownAt=Date.now();
  if(timed){
    // Reading must not be a race against the timer. A click puts the card away early.
    card.addEventListener("click",()=>dismissNotice(card));
    card.addEventListener("pointerenter",()=>clearTimeout(card._timer));
    card.addEventListener("pointerleave",()=>scheduleNotice(card));
  }
  moveNotices(()=>container.append(card));
  if(noticeMotionAllowed()) card.animate([{opacity:0,transform:"translateY(-6px)"},{opacity:1,transform:"none"}],{duration:NOTICE_MOTION.enter,easing:"ease-out"});
  return card;
}
function setNoticeContent(card,tone,title,message){
  const {title:titleNode,text,path}=card._parts,className="notice-card tone-"+tone;
  if(card.className===className && titleNode.textContent===title && text.textContent===message) return;
  setNoticeIcon(path,tone);
  moveNotices(()=>{card.className=className;titleNode.textContent=title;text.textContent=message;});
}
function scheduleNotice(card){
  clearTimeout(card._timer);
  if(!card._leaving && card._durationMs) card._timer=setTimeout(()=>dismissNotice(card),card._durationMs);
}
function dismissNotice(card){
  if(!card || card._leaving) return;
  clearTimeout(card._timer);
  const remove=()=>{card._leaving=null;moveNotices(()=>card.remove());};
  if(!noticeMotionAllowed()){remove();return;}
  card._leaving=card.animate([{opacity:1},{opacity:0}],{duration:NOTICE_MOTION.leave,easing:"ease-in",fill:"forwards"});
  card._leaving.onfinish=remove;
}
// The same notice arrived again while its card was fading out: keep the card.
function keepNotice(card){
  clearTimeout(card._timer);
  if(card._leaving){card._leaving.onfinish=null;card._leaving.cancel();card._leaving=null;}
}
function findNotice(container,key){return Array.from(container?.children||[]).find(card=>card.dataset.key===key)||null;}

// A condition that clears right away would only flash its card, so it stays readable for a moment.
function dismissToastByKey(key,now=false){
  if(!key) return;
  for(const container of [el.toastContainer,el.criticalAlertStack]){
    const card=findNotice(container,String(key));
    if(!card || card._leaving) continue;
    if(now){dismissNotice(card);continue;}
    clearTimeout(card._timer);
    card._timer=setTimeout(()=>dismissNotice(card),Math.max(0,NOTICE_MIN_VISIBLE_MS-(Date.now()-card._shownAt)));
    card._durationMs=NOTICE_MIN_VISIBLE_MS;
  }
}
function dismissTransientNotices(){
  for(const card of Array.from(el.toastContainer?.children||[])) if(card.dataset.sticky!=="1") dismissNotice(card);
}
// Transport and board failures arrive as codes. Say what it means; keep only an unknown code for support.
const NOTICE_REASONS=Object.freeze([
  [/LOCKOUT/,()=>"제어가 잠겨 있습니다(LOCKOUT). "+lockoutRestartAdvice()],
  [/SAFETY_MODE(?!_REQUIRED)/,"안전 모드가 켜져 있어 실행할 수 없습니다."],
  [/ARM_(UNSAFE|RELEASED|LOCK)/,"ARM 상태를 확인하세요."],
  [/NOT_ALLOWED_NOW/,"미션 대기나 비행이 시작되어 멈췄습니다. 착지한 뒤에 다시 받으세요."],
  [/PERMISSION_DENIED/,"보드가 허락하지 않았습니다. 설비 점검을 다시 하세요."],
  [/SEQUENCE_ACTIVE|BUSY/,"보드가 다른 작업을 하고 있습니다. 끝난 뒤 다시 시도하세요."],
  [/GYRO_NOT_READY/,"아직 자이로 데이터가 없습니다. 잠시 후 다시 시도하세요."],
  [/TX_DISABLED/,"USB 명령 보내기가 꺼져 있습니다. 설정에서 켜세요."],
  [/UNSUPPORTED|NOT_FOUND|HTTP[_ ]404/,"이 보드의 펌웨어는 이 기능을 지원하지 않습니다."],
  [/DISCONNECT|NOT_READY|UNAVAILABLE|NO_HTTP_PATH|ENDPOINT|PING FAILED|FAILED TO FETCH|LOAD FAILED|NETWORKERROR/,"보드와 연결이 끊겼습니다. 다시 연결하세요."],
  [/CHUNK|PARSE|MISMATCH|BASE64|B64|EMPTY/,"받은 데이터가 온전하지 않습니다. 다시 시도하세요."],
  [/WRITE_FAIL|SERIAL_FAIL/,"USB로 보내지 못했습니다. 케이블을 확인하세요."],
  [/ZIP|XLSX|SHEET/,"파일이 손상됐거나 지원하지 않는 형식입니다."],
  [/^$|TIMEOUT|TIMED OUT|NO_RESPONSE|NO_CONFIRM|ACK_PENDING|ABORTERROR/,"보드가 응답하지 않았습니다. 연결을 확인하고 다시 시도하세요."]
]);
function noticeReason(reason){
  const raw=String(reason ?? "").trim(),known=NOTICE_REASONS.find(([pattern])=>pattern.test(raw.toUpperCase()));
  if(/[가-힣]/.test(raw)) return raw;
  if(known) return typeof known[1]==="function"?known[1]():known[1];
  return "알 수 없는 문제입니다. 다시 시도하세요."+(/^unknown$/i.test(raw)?"":` (${raw.slice(0,60)})`);
}
// Critical alarms stay until their condition clears and cannot be closed by hand.
function showCriticalAlert(message,key,title){
  const stack=el.criticalAlertStack || (el.criticalAlertStack=document.getElementById("criticalAlertStack"));
  if(!stack) return false;
  let card=findNotice(stack,key);
  if(card){
    keepNotice(card);card._repeat=(card._repeat||1)+1;
    card._parts.count.textContent="×"+card._repeat;card._parts.count.hidden=false;
  }else card=createNoticeCard(stack,key,false);
  card._durationMs=0;
  card.setAttribute("role","alert");
  setNoticeContent(card,"critical",title,message);
  return true;
}
function showToast(message,type,opts={}){
  const container=el.toastContainer || (el.toastContainer=document.getElementById("toastContainer"));
  const rawType=type || "info",critical=String(rawType).toLowerCase()==="critical" || !!opts?.critical,tone=normalizeToastType(rawType),lines=String(message ?? "").split("\n");
  const title=opts?.title?String(opts.title):lines.shift(),text=lines.join(" ").trim(),key=opts?.key?String(opts.key):null;
  if(!title) return;
  recordAlarmHistory(text,rawType,title,key);
  if(critical && showCriticalAlert(text,key || "critical:"+title+text,title)) return;
  if(!container) return;
  const id=key || tone+":"+title+text;
  let card=findNotice(container,id);
  if(card) keepNotice(card);
  else{
    card=createNoticeCard(container,id,true);
    card.setAttribute("role","status");
    const transient=Array.from(container.children).filter(node=>node!==card && node.dataset.sticky!=="1" && !node._leaving);
    transient.slice(0,Math.max(0,transient.length+1-NOTICE_LIMIT)).forEach(dismissNotice);
  }
  if(opts?.sticky) card.dataset.sticky="1"; else delete card.dataset.sticky;
  setNoticeContent(card,tone,title,text);
  card._durationMs=opts?.duration || (tone==="error" || tone==="warn"?5000:3500);
  scheduleNotice(card);
}
// Left-hand cards (split setup, modals, docked tools) share the rail's corner: wait below the open one,
// or beside it when too little height is left for a notice.
const NOTICE_CARD_SELECTOR="#desktopSplitEntry,#statusDetailCard,#controlCenterPanel.is-detail,.side-modal:not(.hidden) > :first-child";
const noticeCardObserver=typeof ResizeObserver==="undefined"?null:new ResizeObserver(()=>placeNotificationRail());
function placeNotificationRail(){
  const rail=document.querySelector(".notification-rail");
  if(!rail) return;
  let bottom=0,right=0,cardLeft=0;
  if(isDesktopLayout()) document.querySelectorAll(NOTICE_CARD_SELECTOR).forEach(card=>{
    noticeCardObserver?.observe(card);
    const box=card.getBoundingClientRect();
    if(!box.height || getComputedStyle(card).visibility==="hidden") return;
    if(box.bottom>bottom) cardLeft=box.left;
    bottom=Math.max(bottom,box.bottom);right=Math.max(right,box.right);
  });
  const below=bottom>0 && bottom+90<=window.innerHeight;
  const top=below?`${Math.round(bottom+8)}px`:"",left=bottom>0?`${Math.round(below?cardLeft:right+8)}px`:"";
  if(top===rail.style.getPropertyValue("--notification-top") && left===rail.style.getPropertyValue("--notification-left")) return;
  moveNotices(()=>{rail.style.setProperty("--notification-top",top);rail.style.setProperty("--notification-left",left);});
}
function mountNotificationRail(){
  placeNotificationRail();
  window.addEventListener("resize",placeNotificationRail);
}
