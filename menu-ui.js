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
  if (reduced.matches || !source) return;
  const box = source.getBoundingClientRect();
  if (box.width && box.height) return {box,icon:source.cloneNode(true)};
}

export function flyIcon(from,target) {
  stopIconFlight();
  if (!from || !target || reduced.matches || !target.animate) return;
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
