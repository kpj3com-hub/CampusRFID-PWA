const shapes = {
  home: '<path d="m5 15 11-9 11 9m-18-2v13h14V13m-11 13v-7h8v7"/>',
  history: '<path d="M6 15a10 10 0 1 1 3 8M6 8v7h7m3-4v6l4 2"/>',
  attendance: '<circle cx="14" cy="15" r="10"/><path class="clock-hand" d="M14 8v7l4 3"/><path class="icon-detail" d="m22 23 2 2 5-5"/>',
  loans: '<g class="parcel"><path d="m6 13 9-5 9 5v10l-9 5-9-5zM6 13l9 5 9-5m-9 5v10m-4-17 9 5"/></g><path class="icon-detail" d="M21 6h7m-3-3 3 3-3 3"/>',
  inventory: '<path d="M5 12V6h6m10 0h6v6m0 8v6h-6m-10 0H5v-6m6-9v10m5-10v10m5-10v10"/><path class="scan-beam icon-detail" d="M4 16h24"/>',
  registry: '<g class="id-card"><rect x="4" y="8" width="24" height="17" rx="4"/><circle cx="12" cy="14" r="2.4"/><path d="M8 21a4 4 0 0 1 8 0m4-8h4m-4 5h4"/></g><path class="icon-detail" d="M25 3v6m-3-3h6"/>',
  reports: '<path d="M5 6v21h23"/><path class="chart-bar" d="M10 23v-6m6 6V12m6 11V7"/>',
  backup: '<path d="M8 23H7a5 5 0 0 1-1-10 8 8 0 0 1 15-2 6 6 0 0 1 2 12h-2"/><path class="upload-arrow icon-detail" d="M15 28V15m-4 4 4-4 4 4"/>',
  settings: '<g class="gear"><path d="m14 5-1 4-3 1-4-2-2 4 3 2v4l-3 2 2 4 4-2 3 1 1 4h4l1-4 3-1 4 2 2-4-3-2v-4l3-2-2-4-4 2-3-1-1-4z"/><circle cx="16" cy="16" r="4"/></g>',
  rfid: '<rect x="4" y="9" width="12" height="16" rx="3"/><path d="M8 14h4m-4 5h4"/><path class="rfid-wave icon-detail" d="M20 12c3 2 3 6 0 8m4-11c5 4 5 10 0 14"/>',
};
const svgNamespace = 'http://www.w3.org/2000/svg';
export function menuIcon(name,css) {
  if (!Object.hasOwn(shapes,name)) return;
  const icon = document.createElementNS(svgNamespace,'svg');
  icon.setAttribute('viewBox','0 0 32 32');
  icon.setAttribute('aria-hidden','true');
  icon.setAttribute('focusable','false');
  icon.setAttribute('class',css+' campus-icon icon-'+name);
  icon.innerHTML = shapes[name];
  return icon;
}

const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let activeFlight;
export function stopIconFlight() {
  if (!activeFlight) return;
  delete activeFlight.anchor.dataset.flightTarget;
  activeFlight.animation.cancel();
  activeFlight = undefined;
}

export function takeIcon(source) {
  if (reduced.matches || !source || source.closest('#nav')) return;
  const box = source.getBoundingClientRect();
  if (box.width && box.height) return {box,icon:source.cloneNode(true)};
}

export function flyIcon(from,target) {
  stopIconFlight();
  if (!from || !target || target.closest('#nav') || reduced.matches || !target.animate) return;
  const to = target.getBoundingClientRect();
  if (!to.width || !to.height) return;
  const {box,icon} = from;
  const flight = document.createElement('div');
  flight.className = 'menu-flight';
  flight.setAttribute('aria-hidden','true');
  Object.assign(flight.style,{left:box.left+'px',top:box.top+'px',width:box.width+'px',height:box.height+'px'});
  flight.classList.add('icon-pressed');
  flight.append(icon);
  const key = target.dataset.routeIcon;
  const anchor = target.closest('#screen') ?? document.querySelector('#nav');
  anchor.dataset.flightTarget = key;
  document.body.append(flight);
  const end = 'translate('+(to.left-box.left)+'px,'+(to.top-box.top)+'px) scale('+to.width/box.width+','+to.height/box.height+')';
  const animation = flight.animate([
    {transform:'translate(0,0) scale(1)',opacity:.95},
    {transform:end,opacity:1},
  ],{duration:400,easing:'cubic-bezier(.18,.73,.25,1)'});
  const finish = () => {
    flight.remove();
    if (activeFlight?.animation === animation) {
      activeFlight = undefined;
      delete anchor.dataset.flightTarget;
    }
  };
  activeFlight = {animation,anchor};
  animation.finished.then(finish,finish);
}

function cancelForLayout() { stopIconFlight(); }
window.addEventListener('resize',cancelForLayout);
reduced.addEventListener?.('change',cancelForLayout);

/* One persistent orb, one rail. No dock item participates in menu flights. */
const dockStates = new WeakMap();
function dockGeometry(state) {
  const {nav,links} = state;
  const box = nav.getBoundingClientRect();
  if (!box.width) return;
  const index = Math.max(0,links.findIndex(link => link.dataset.destination === state.selected));
  const centers = links.map(link => {
    const b = link.getBoundingClientRect();
    return b.left + b.width/2 - box.left;
  });
  return {w:box.width,index,centers};
}
function drawDock(state,position,bounce=0,angle=0) {
  const g = dockGeometry(state);
  if (!g) return;
  const {w} = g;
  const c = position*w, h=100, top=29;
  const radius = Math.min(22,w/14);
  const size = Math.min(48,Math.max(24,w/4-14));
  const left = Math.min(65,Math.max(0,c-radius));
  const right = Math.min(65,Math.max(0,w-radius-c));
  const depth = size/2+8;
  state.rail.setAttribute('viewBox','0 0 '+w+' '+h);
  state.path.setAttribute('d',[
    'M 0 '+(top+radius),'Q 0 '+top+' '+radius+' '+top,
    'L '+(c-left)+' '+top,
    'C '+(c-left*.55)+' '+top+' '+(c-left*.7)+' '+(top+depth)+' '+c+' '+(top+depth),
    'C '+(c+right*.7)+' '+(top+depth)+' '+(c+right*.55)+' '+top+' '+(c+right)+' '+top,
    'L '+(w-radius)+' '+top,'Q '+w+' '+top+' '+w+' '+(top+radius),
    'L '+w+' '+(h-radius),'Q '+w+' '+h+' '+(w-radius)+' '+h,
    'L '+radius+' '+h,'Q 0 '+h+' 0 '+(h-radius),'Z'
  ].join(' '));
  state.orb.style.width = state.orb.style.height = size+'px';
  state.orb.style.left = c+'px';
  state.orb.style.top = (top+2)+'px';
  state.orb.style.transform = 'translate(-50%,calc(-50% + '+bounce+'px))';
  state.surface.style.transform = 'rotate('+angle+'deg)';
}
function createDock(nav) {
  const rail = document.createElementNS(svgNamespace,'svg');
  rail.setAttribute('class','dock-rail');
  rail.setAttribute('aria-hidden','true');
  const path = document.createElementNS(svgNamespace,'path');
  rail.append(path);
  const orb = document.createElement('div');
  orb.className = 'dock-orb';
  orb.setAttribute('aria-hidden','true');
  const surface = document.createElement('div');
  surface.className = 'dock-surface';
  const symbol = document.createElement('div');
  symbol.className = 'dock-symbol';
  orb.append(surface,symbol);
  nav.prepend(rail);
  nav.append(orb);
  const state = {nav,rail,path,orb,surface,symbol,links:[...nav.querySelectorAll('.dock-link')],
    selected:undefined,pos:undefined,y:0,angle:0,frame:0};
  const settle = () => {
    cancelAnimationFrame(state.frame);
    state.frame=0;
    const g=dockGeometry(state);
    if (!g || state.selected===undefined) return;
    state.pos=g.centers[g.index]/g.w;
    state.y=0;
    drawDock(state,state.pos,0,state.angle);
  };
  if (typeof ResizeObserver !== 'undefined') {
    state.observer = new ResizeObserver(settle);
    state.observer.observe(nav);
  } else window.addEventListener('resize',settle);
  reduced.addEventListener?.('change',settle);
  return state;
}
export function updateDock(nav,selected) {
  let state=dockStates.get(nav);
  if (!state) {
    state=createDock(nav);
    dockStates.set(nav,state);
  }
  if (state.selected===selected) return;
  const previous=state.selected;
  state.selected=selected;
  state.orb.dataset.selected=selected;
  const icon=menuIcon(selected==='connection'?'settings':selected,'dock-orb-icon');
  if (icon) state.symbol.replaceChildren(icon);
  const g=dockGeometry(state);
  if (!g) return;
  const to=g.centers[g.index]/g.w;
  cancelAnimationFrame(state.frame);
  state.frame=0;
  if (previous===undefined || reduced.matches || state.pos===undefined) {
    state.pos=to;state.y=0;
    drawDock(state,to,0,state.angle);
    return;
  }
  const from=state.pos, initialY=state.y, initialAngle=state.angle, start=performance.now();
  const size=Math.min(48,Math.max(24,g.w/4-14));
  function step(now) {
    const t=Math.min(1,Math.max(0,(now-start)/480));
    const roll=Math.min(1,t/.8), ease=roll*roll*(3-2*roll);
    state.pos=from+(to-from)*ease;
    state.y=initialY*(1-t)-(t<.55?0:6*Math.sin(Math.PI*(t-.55)/.45));
    state.angle=initialAngle+(to-from)*g.w/(size/2)*180/Math.PI*ease;
    if(t===1){state.pos=to;state.y=0;}
    drawDock(state,state.pos,state.y,state.angle);
    state.frame=t<1?requestAnimationFrame(step):0;
  }
  state.frame=requestAnimationFrame(step);
}
