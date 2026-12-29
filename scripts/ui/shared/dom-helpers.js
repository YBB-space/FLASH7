/* Small DOM rules shared by the PC and mobile screens. */
// Put a moved node back. The sibling it stood before may have moved or gone meanwhile; then it goes last.
function returnNodeHome(node, parent, next){
  if(parent) parent.insertBefore(node, next && next.parentNode === parent ? next : null);
}

// A portal remembers one node's home while the node is shown elsewhere. Both report whether they moved it;
// screen-specific classes, layout and focus stay with the caller.
function moveToPortal(portal, node, mount){
  if(!node || portal.mounted || !node.parentNode) return false;
  portal.homeParent = node.parentNode;
  portal.homeNextSibling = node.nextSibling;
  portal.mounted = true;
  mount.appendChild(node);
  return true;
}
function restoreFromPortal(portal, node){
  if(!node || !portal.mounted) return false;
  returnNodeHome(node, portal.homeParent, portal.homeNextSibling);
  portal.homeParent = null;
  portal.homeNextSibling = null;
  portal.mounted = false;
  return true;
}

// Show which button of a group is chosen, for the eye and for screen readers. Tabs use aria-selected, switches aria-pressed.
function markActiveButtons(buttons, isActive, stateAttribute = "aria-selected"){
  (buttons || []).forEach((button)=>{
    const active = !!isActive(button);
    button.classList.toggle("is-active", active);
    button.setAttribute(stateAttribute, active ? "true" : "false");
  });
}

// A card that flips a switch from anywhere on it. The pill inside answers for itself, and a held key counts once.
function bindToggleTile(tile, pill, input){
  if(!input) return;
  if(pill) pill.addEventListener("click", ()=>toggleInput(input));
  if(!tile) return;
  const onPill = (ev)=>!!(ev.target && ev.target.closest(".pill-toggle"));
  tile.addEventListener("click", (ev)=>{
    if(!onPill(ev)) toggleInput(input);
  });
  tile.addEventListener("keydown", (ev)=>{
    if((ev.key !== "Enter" && ev.key !== " ") || onPill(ev)) return;
    ev.preventDefault();
    if(!ev.repeat) toggleInput(input);
  });
}

// A click on the dimmed area around a window closes it; a click inside the window does not.
function bindBackdropClose(overlay, close){
  if(!overlay) return;
  overlay.addEventListener("click", (ev)=>{ if(ev.target === overlay) close(); });
}

// Text that comes from a file, the board or the user, made safe to place in HTML.
function escapeHtmlText(text){
  return String(text == null ? "" : text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
