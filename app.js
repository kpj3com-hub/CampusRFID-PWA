import {HttpTransport} from './transport.js';
import {parseProfile,verifyProfile,readRememberedOperator,rememberOperator} from './profile.js';
import {pasteQrImage,qrImageTypes,scanQr,scanQrImage} from './qr-camera.js';
import {certificateBytes,detectPlatform,platforms} from './setup.js';
import {copy} from './i18n.js';
import {download,importWorkbook,reportPdf,template,workbook} from './files.js';

const pages = ['home','history','reports','connection'];
const modules = ['attendance','loans','inventory','registry'];
const mainRoutes = new Set([...pages.slice(1),...modules]);
const subRoutes = new Set(['setup','backup']);
const routeKey = 'campusNavigation';
const routeEntry = historyState => {
  const entry = historyState?.[routeKey];
  if ((entry?.route === 'exit' && entry.depth === 0) ||
      (entry?.route === 'home' && entry.depth === 1) ||
      (mainRoutes.has(entry?.route) && entry.depth === 2) ||
      (subRoutes.has(entry?.route) && (entry.depth === 2 || entry.depth === 3))) return entry;
};
const browserHistory = window.history;
let currentRoute = routeEntry(browserHistory.state) ?? {route:'home',depth:1};
let historyArmed = Boolean(routeEntry(browserHistory.state));
let traversal;
let leaving = false;
let leaveTimer;
let exitDialog;
const editedForms = new WeakSet();
const actionIcons = {
  scanQr:'qr', setupScan:'qr', connect:'esp32', setupStart:'wifi', backup:'backup',
  enrolScanCard:'rfid', enrolScanTag:'rfid', confirm:'confirm', saveLoan:'confirm',
  exportXlsx:'xlsx', downloadTemplate:'xlsx', exportPdf:'pdf',
};
let language = localStorage.getItem('campus-language') === 'en' ? 'en' : 'th';
let page = currentRoute.route === 'exit' ? 'home' : currentRoute.route;
let setupPlatform = detectPlatform(navigator);
let setupProfile;
let setupProof;
let setupVerification;
let api;
const savedProfileKey = 'campus-remembered-operator';
const legacyProfileKey = 'campus-encrypted-profile';
let pendingReconnect;
let state;
let sessionRecovery;
let reachable = false;
let rfidObserved = false;
let latestWorkflowScan;
let wakeEventPoll;
let catalog;
let catalogLoading;
let loanAvailability;
let homeCatalogRequested = false;
const lastCategoryKey = 'campus-last-equipment-category';
let lastCategory = localStorage.getItem(lastCategoryKey) ?? '';
let equipmentQuery = '';
const equipmentPage = {loans:0,inventory:0};
let redrawEquipment;
const catalogIndex = new WeakMap();
const catalogPages = new Set(['attendance','loans','inventory','registry','history','reports']);
let eventLoop;
let entity = 'subjects';
let selectedRow;
let report;
let history;
let filter = {};
let historyScope = "";
let historyOffset = 0;
let importPreview;
const xlsxType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const screen = document.querySelector('#screen');
const flash = document.querySelector('#flash');
const recoveryNotice = document.createElement('div');
recoveryNotice.hidden = true;
screen.before(recoveryNotice);
const installedMode = window.matchMedia('(display-mode: fullscreen), (display-mode: standalone)');
let installPrompt;
let installing = false;
let installedInTab = false;
let showInstallHelp = false;
const t = key => copy[key]?.[language === 'en' ? 1 : 0] ?? String(key);
const empty = () => element('p',t('noRows'),'muted');
const rowName = row => language === 'en' ? row?.nameEn || row?.name : row?.name || row?.nameEn;
function catalogRow(entity,id) {
  const rows = catalog?.[entity];
  if (!rows) return;
  if (!catalogIndex.has(rows)) catalogIndex.set(rows,new Map(rows.map(row => [row.id,row])));
  return catalogIndex.get(rows).get(id);
}
const displayName = (entity, id) => rowName(catalogRow(entity,id)) ?? id;
const errorText = code => t(Object.hasOwn(copy,code) ? code : 'deviceCommandError');
const knownDate = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const prettyDate = value => value ? new Date(value).toLocaleString(language === 'th' ? 'th-TH' : 'en-GB') : '—';

function element(tag, content, css) {
  const out = document.createElement(tag);
  if (content !== undefined) out.textContent = content;
  if (css) out.className = css;
  return out;
}
function panel(...children) {
  const out = element('section', undefined, 'panel');
  out.append(...children);
  return out;
}
function status(message, error = false) {
  flash.dataset.message = message === 'CONNECTION_FAILED' && !navigator.onLine ? 'WIFI_UNAVAILABLE' : message;
  flash.textContent = error ? errorText(flash.dataset.message) : t(flash.dataset.message);
  flash.classList.toggle('error',error);
  flash.hidden = false;
}
let foregroundRequests = 0;
let profileSwitching = false;
let backgroundRequest;
const delay = ms => new Promise(resolve => setTimeout(resolve,ms));

async function runBackground(run) {
  const controller = new AbortController();
  const work = {controller,done:run(controller.signal)};
  backgroundRequest = work;
  try { await work.done; }
  finally { if (backgroundRequest === work) backgroundRequest = undefined; }
}

async function act(run) {
  if (leaving || foregroundRequests || profileSwitching) return;
  foregroundRequests++;
  let failure;
  updateLeaveDialog();
  try {
    const reconnect = pendingReconnect;
    if (reconnect) {
      pendingReconnect = undefined;
      reconnect.client.close();
      await reconnect.done.catch(() => {});
    }
    const background = backgroundRequest;
    if (background) {
      const settled = background.done.catch(() => {});
      // Let a nearly finished read release its HTTPS connection before canceling it.
      await Promise.race([settled,delay(80)]);
      if (backgroundRequest === background) background.controller.abort();
      await settled;
    }
    await run();
  } catch (err) {
    failure = err.message;
    status(failure,true);
  } finally {
    foregroundRequests--;
    updateLeaveDialog(failure);
  }
}

function uiIcon(name, css = 'button-icon') {
  const icon = element('img',undefined,css);
  icon.src = './ui-'+name+'.png';
  icon.alt = '';
  icon.decoding = 'async';
  return icon;
}

function button(key, run, cls) {
  const out = element('button',t(key),cls);
  if (actionIcons[key]) out.prepend(uiIcon(actionIcons[key]));
  out.type = 'button';
  out.addEventListener('click', async () => {
    out.disabled = true;
    try { await act(run); } finally { out.disabled = out.hasAttribute('data-session-write') && Boolean(sessionRecovery); }
  });
  return out;
}
function input(name, caption, value = '', type = 'text', optional = false) {
  const field = element('input');
  field.name = name;
  field.type = type;
  field.value = value;
  field.required = !optional;
  if (type === 'password') field.autocomplete = 'off';
  return labelled(caption,field);
}
function labelled(caption, field) {
  const wrap = element('label');
  wrap.append(element('span',t(caption)),field);
  return wrap;
}
function select(name, caption, options, value = '', multiple = false) {
  const field = element('select');
  field.name = name;
  field.required = !multiple;
  field.multiple = multiple;
  for (const [id,label] of options) {
    const option = element('option',label);
    option.value = id;
    option.selected = multiple ? value.includes(id) : value === id;
    field.append(option);
  }
  return labelled(caption,field);
}
const choices = names => names.map(name => [name,t(name)]);
const options = (name,predicate = () => true) => (catalog?.[name] ?? [])
  .filter(row => row.active !== false && predicate(row)).map(row => [row.id,rowName(row)]);
function form(fields, caption, submit) {
  const out = element('form');
  const grid = element('div',undefined,'grid');
  grid.append(...fields);
  const submitButton = element('button',t(caption));
  submitButton.type = 'submit';
  out.append(grid,submitButton);
  for (const event of ['input','change']) out.addEventListener(event,() => editedForms.add(out));
  out.addEventListener('submit', async event => {
    event.preventDefault();
    submitButton.disabled = true;
    try {
      await act(async () => {
        if (await submit(new FormData(out)) !== false) editedForms.delete(out);
      });
    }
    finally { submitButton.disabled = submitButton.hasAttribute('data-session-write') && Boolean(sessionRecovery); }
  });
  return out;
}
function table(headers, rows) {
  if (!rows.length) return empty();
  const holder = element('div',undefined,'scroll');
  const grid = element('table');
  grid.setAttribute('role','table');
  const headings = grid.createTHead().insertRow();
  headings.setAttribute('role','row');
  for (const header of headers) {
    const th = element('th',t(header));
    th.scope = 'col';
    th.setAttribute('role','columnheader');
    headings.append(th);
  }
  const body = grid.createTBody();
  for (const row of rows) {
    const line = body.insertRow();
    line.setAttribute('role','row');
    for (const [index,value] of row.entries()) {
      const cell = line.insertCell();
      cell.setAttribute('role','cell');
      const label = element('span',headers[index],'cell-label');
      label.setAttribute('aria-hidden','true');
      cell.append(label);
      if (value instanceof Node) cell.append(value);
      else cell.textContent = value ?? '—';
    }
  }
  holder.append(grid);
  return holder;
}

async function refresh(client = api, reloadCatalog = false, signal) {
  const current = await client.request('status',undefined,signal);
  if (signal?.aborted || client !== api) return;
  if (current?.role !== state.role || !Object.hasOwn(current,'session')) throw new Error('PROFILE_MISMATCH');
  const records = reloadCatalog ? await client.request('catalog',undefined,signal) : catalog;
  if (!signal?.aborted && client === api) { state = current; if (reloadCatalog) useCatalog(records); return current; }
}

function updateSessionRecovery() {
  const pending = sessionRecovery?.client === api ? sessionRecovery : undefined;
  recoveryNotice.hidden = !pending;
  recoveryNotice.replaceChildren();
  if (pending) {
    const message = element('p',t('sessionStatusUnavailable'));
    message.setAttribute('role','status');
    recoveryNotice.append(panel(message,button('checkSessionStatus',() => reconcileSession(pending),'secondary')));
  }
  for (const control of screen.querySelectorAll('[data-session-write]')) {
    control.disabled = Boolean(pending);
  }
}

function completeSessionRecovery(client) {
  if (sessionRecovery?.client !== client || !Object.hasOwn(state,'session')) return false;
  const {message,id} = sessionRecovery;
  sessionRecovery = undefined;
  if (message === 'roundCancelled' && latestWorkflowScan?.id === id) latestWorkflowScan = undefined;
  if (message === 'saved' && latestWorkflowScan?.id === id) {
    latestWorkflowScan = {...latestWorkflowScan,pending:false,saved:true};
  }
  updateSessionRecovery();
  if (message) status(message,message === 'sessionResultUnknown' || message === 'CANNOT_CANCEL');
  else flash.hidden = true;
  return true;
}

async function reconcileSession(pending) {
  const {client} = pending;
  const before = state?.session;
  try {
    const current = await refresh(client);
    if (!current || client !== api || pending !== sessionRecovery) return;
  } catch {
    if (client !== api || pending !== sessionRecovery) return;
    reachable = false;
    flash.hidden = true;
    updateSessionRecovery();
    updateWorkConnection();
    redrawEquipment?.();
    return;
  }
  const keepDraft = !before && !state.session && hasSessionDraft();
  reachable = true;
  completeSessionRecovery(client);
  if (!keepDraft) render();
  else { updateWorkConnection(); redrawEquipment?.(); }
  wakeEventPoll?.();
}

async function sessionAction(action, data) {
  if (sessionRecovery) return false;
  const client = api;
  let message;
  try {
    const reply = await client.request('session/'+action,data);
    if (client === api && reply?.loanChange) applyLoanChange(reply.loanChange);
    if (action === 'cancel') message = reply?.cancelled === true ? 'roundCancelled' : 'sessionResultUnknown';
    else if (action === 'confirm') message = reply?.transactionId ? 'saved' : 'sessionResultUnknown';
    else if (!reply?.id) message = 'sessionResultUnknown';
  } catch (error) {
    if (['SESSION_EXISTS','CANNOT_CANCEL'].includes(error.message)) message = error.message;
    else if (['CONNECTION_FAILED','NO_ACTIVE_SESSION'].includes(error.message)) message = 'sessionResultUnknown';
    else throw error;
  }
  if (client !== api) return false;
  sessionRecovery = {client,message,id:data.id};
  await reconcileSession(sessionRecovery);
  return action !== 'start' || Boolean(state?.session && !sessionRecovery);
}

async function loadReport(client,filters,signal) {
  const merged = {attendance:[],unmatchedExits:[],activityHours:[]};
  const rounds = new Map();
  const query = new URLSearchParams(filters);
  let revision, offset = 0;
  for (;;) {
    query.set('offset',String(offset));
    const slice = await client.request('report?'+query,undefined,signal);
    if (revision !== undefined && slice.revision !== revision) throw new Error('REPORT_CHANGED');
    revision = slice.revision;
    merged.checkInCount = slice.checkInCount;
    merged.checkOutCount = slice.checkOutCount;
    for (const row of slice.attendance) {
      const key = row.roundId ?? JSON.stringify([row.subjectId,row.year,row.term,row.occurrence]);
      if (!rounds.has(key)) rounds.set(key,{...row,present:[],absent:[]});
      rounds.get(key).present.push(...row.present);
      rounds.get(key).absent.push(...row.absent);
    }
    merged.unmatchedExits.push(...slice.unmatchedExits);
    merged.activityHours.push(...slice.activityHours);
    if (slice.nextOffset == null) break;
    if (!Number.isSafeInteger(slice.nextOffset) || slice.nextOffset <= offset) throw new Error('REPORT_CHANGED');
    offset = slice.nextOffset;
  }
  merged.attendance = [...rounds.values()];
  return merged;
}
let viewRequest = 0;
async function updateView(signal) {
  const client = api;
  const requestedPage = page;
  const request = ++viewRequest;
  if (requestedPage === 'history') {
    const query = new URLSearchParams({offset:String(historyOffset)});
    if (historyScope) {
      const [key,value] = historyScope.split(':');
      query.set(key,value);
    }
    const rows = await client.request('history?'+query,undefined,signal);
    if (signal?.aborted || client !== api || requestedPage !== page || request !== viewRequest) return;
    history = rows;
  }
  if (requestedPage === 'reports') {
    const rows = await loadReport(client,filter,signal);
    if (signal?.aborted || client !== api || requestedPage !== page || request !== viewRequest) return;
    report = rows;
  }
  render();
}
function armHistory() {
  if (historyArmed) return;
  browserHistory.replaceState({[routeKey]:{route:'exit',depth:0}},'');
  browserHistory.pushState({[routeKey]:currentRoute},'');
  historyArmed = true;
}

function hasDraft() {
  return Boolean((page === 'registry' && importPreview) ||
    [...screen.querySelectorAll('form')].some(form => editedForms.has(form)));
}

function hasSessionDraft() {
  return editedForms.has(screen.querySelector('[data-session-start]'));
}

function traverse(depth, done, onTimeout) {
  const entry = routeEntry(browserHistory.state);
  if (!entry) return;
  if (entry.depth === depth) { done?.(); return; }
  const pending = {depth,done};
  traversal = pending;
  setTimeout(() => {
    if (traversal === pending) {
      traversal = undefined;
      onTimeout?.();
    }
  },750);
  browserHistory.go(depth - entry.depth);
}

function writeRoute(entry) {
  browserHistory.pushState({[routeKey]:entry},'');
  currentRoute = entry;
}

function updateLeaveDialog(failure) {
  if (!exitDialog?.open) return;
  exitDialog.querySelector('[data-leave-active]').hidden = !(state?.session || capture);
  exitDialog.querySelector('[data-leave-draft]').hidden = !hasDraft();
  exitDialog.querySelector('[data-leave-confirm]').disabled = Boolean(foregroundRequests);
  const feedback = exitDialog.querySelector('[data-leave-feedback]');
  if (foregroundRequests) feedback.textContent = t('leaveBusy');
  else if (failure) feedback.textContent = errorText(
    ['CONNECTION_FAILED','CAPTURE_UNCERTAIN'].includes(failure) ? 'leaveUncertain' : failure,
  );
  else if (sessionRecovery) feedback.textContent = t('sessionStatusUnavailable');
  else if (!flash.hidden && flash.dataset.message === 'sessionResultUnknown') feedback.textContent = flash.textContent;
  else feedback.textContent = '';
  feedback.hidden = !feedback.textContent;
}

function showLeaveDialog(confirmAction, exit) {
  if (exitDialog?.open) return;
  const dialog = element('dialog',undefined,'leave-dialog');
  const heading = element('h2',t(exit ? 'exitApp' : 'leavePage'));
  heading.id = 'leave-dialog-title';
  dialog.setAttribute('aria-labelledby',heading.id);
  const actions = element('div',undefined,'actions');
  const stay = element('button',t('keepUsing'),'secondary');
  const leave = element('button',t(exit ? 'exitButton' : 'leaveButton'));
  leave.dataset.leaveConfirm = '';
  stay.type = leave.type = 'button';
  stay.autofocus = true;
  stay.addEventListener('click',() => dialog.close());
  leave.addEventListener('click',() => {
    if (foregroundRequests) return;
    dialog.close();
    confirmAction();
  });
  dialog.addEventListener('close',() => {
    if (exitDialog === dialog) exitDialog = undefined;
    dialog.remove();
  });
  actions.append(stay,leave);
  const active = element('p',t('leaveActive'));
  active.dataset.leaveActive = '';
  const draft = element('p',t('leaveDraft'));
  draft.dataset.leaveDraft = '';
  const feedback = element('p');
  feedback.dataset.leaveFeedback = '';
  feedback.setAttribute('role','status');
  feedback.hidden = true;
  dialog.append(heading,active,draft,feedback,actions);
  document.body.append(dialog);
  exitDialog = dialog;
  dialog.showModal();
  updateLeaveDialog();
}

function leaveApp() {
  if (foregroundRequests) return;
  if (installedMode.matches || navigator.standalone === true) {
    window.close();
    if (!window.closed) status('exitWindow');
    return;
  }
  leaving = true;
  leaveTimer = setTimeout(() => {
    leaving = false;
    if (routeEntry(browserHistory.state)?.route !== 'exit') return;
    traverse(1,() => status('exitWindow'));
  },900);
  traverse(0,() => browserHistory.back());
}

function onBackOrForward(event) {
  const entry = routeEntry(event.state);
  if (!entry) return;
  if (traversal?.depth === entry.depth) {
    const {done} = traversal;
    traversal = undefined;
    done?.();
    return;
  }
  if (traversal) return;
  if (leaving) return;
  if (entry.depth === currentRoute.depth && entry.route === currentRoute.route) return;
  const dialog = document.querySelector('dialog[open]');
  if (dialog || foregroundRequests || entry.route === 'exit' || hasDraft()) {
    const restoreDepth = currentRoute.depth;
    traverse(restoreDepth,() => {
      if (dialog) dialog.close();
      else if (entry.route === 'exit') showLeaveDialog(leaveApp,true);
      else if (hasDraft()) showLeaveDialog(() => {
        traverse(entry.depth,() => applyHistoryRoute(entry));
      },false);
    });
    return;
  }
  applyHistoryRoute(entry);
}

function applyHistoryRoute(entry, cancelLocalCapture = false) {
  importPreview = undefined;
  currentRoute = entry;
  void act(() => showRoute(entry.route,cancelLocalCapture));
}

function backWithinApp() {
  const dialog = document.querySelector('dialog[open]');
  if (dialog) { dialog.close(); return; }
  if (page === 'home' || traversal || leaving || foregroundRequests) return;
  const entry = routeEntry(browserHistory.state);
  const parent = subRoutes.has(page) && currentRoute.depth === 3
    ? {route:'connection',depth:2} : {route:'home',depth:1};
  const showParent = () => {
    browserHistory.replaceState({[routeKey]:parent},'');
    applyHistoryRoute(parent);
  };
  const fallback = () => {
    if (hasDraft()) showLeaveDialog(showParent,false);
    else showParent();
  };
  if (entry?.route === page && entry.depth > 1) {
    traverse(entry.depth - 1,() => onBackOrForward({state:browserHistory.state}),fallback);
  } else fallback();
}

async function navigate(next) {
  if (traversal || next === page) return;
  armHistory();
  const depth = next === 'home' ? 1 : subRoutes.has(next) ? Math.min(currentRoute.depth + 1,3) : 2;
  const entry = {route:next,depth};
  if (next === 'home') {
    traverse(1,() => applyHistoryRoute(entry,true));
    return;
  }
  if (depth <= currentRoute.depth) {
    // Push from the parent so the browser discards forward entries from the old branch.
    traverse(depth - 1,() => {
      writeRoute(entry);
      applyHistoryRoute(entry,true);
    });
    return;
  }
  writeRoute(entry);
  await showRoute(next,true);
}

async function showRoute(next, cancelLocalCapture = false) {
  const cancellation = cancelLocalCapture && capture && next !== 'registry' ? cancelCapture() : undefined;
  if (page === 'setup' && next !== 'setup') setupProfile = setupProof = setupVerification = undefined;
  flash.hidden = true;
  page = next;
  if (page === 'history') historyOffset = 0;
  render();
  window.scrollTo(0,0);
  screen.focus({preventScroll:true});
  if (cancellation) await cancellation;
  if (api && page === 'home' && state?.session && !catalog) {
    await loadHomeCatalog(api);
    if (page === 'home' && catalog) render();
  }
  if (api && catalogPages.has(page)) await showPageData();
}
async function showPageData() {
  const client = api;
  if (!client) return;
  if (!catalog) {
    const loading = catalogLoading ?? client.request('catalog');
    catalogLoading = loading;
    render();
    try {
      const records = await loading;
      if (api === client) useCatalog(records);
    } finally {
      if (catalogLoading === loading) catalogLoading = undefined;
      if (api === client) render();
    }
  }
  if (api === client && ['history','reports'].includes(page)) await updateView();
}
function pollingPaused() {
  const editing = document.activeElement;
  return foregroundRequests || capture || document.hidden || (hasDraft() && !hasSessionDraft()) ||
    (screen.contains(editing) && editing.matches('input, select, textarea') &&
      (['registry','connection','setup'].includes(page) || (editing.name === 'uid' && editing.value !== '')));
}
function waitForEventPoll(ms) {
  return new Promise(resolve => {
    const wake = () => {
      clearTimeout(timer);
      if (wakeEventPoll === wake) wakeEventPoll = undefined;
      resolve();
    };
    const timer = setTimeout(wake,ms);
    wakeEventPoll = wake;
  });
}
function useCatalog(records) {
  catalog = records;
  if (Number.isSafeInteger(records?.loanRevision) && Array.isArray(records.loanedItemIds)) {
    if (!loanAvailability || records.loanRevision >= loanAvailability.revision) {
      loanAvailability = {revision:records.loanRevision,ids:new Set(records.loanedItemIds)};
    }
  }
}

function applyLoanChange(data) {
  if (!loanAvailability || data.previousLoanRevision !== loanAvailability.revision ||
      !Number.isSafeInteger(data.loanRevision) || typeof data.loanItemId !== 'string' ||
      typeof data.loaned !== 'boolean') return;
  if (data.loaned) loanAvailability.ids.add(data.loanItemId);
  else loanAvailability.ids.delete(data.loanItemId);
  loanAvailability.revision = data.loanRevision;
}

function rememberWorkflowScan(events, round) {
  if (!round) return;
  for (const {type,data} of events) {
    if (!data || (data.id !== round.id && !(type === 'scan.rejected' && !data.id))) continue;
    if (type === 'scan.rejected' && data.code) {
      latestWorkflowScan = {id:round.id,kind:round.kind,error:data.code};
    } else if (type === 'session.closed' && !data.personId && !data.loanItemId && latestWorkflowScan?.id === round.id) {
      latestWorkflowScan = {...latestWorkflowScan,error:undefined,pending:false,saved:true};
    } else if (type === 'scan.accepted' && (data.personId || data.itemId) ||
               type === 'session.closed' && (data.personId || data.loanItemId)) {
      const pending = data.pending ?? (type === 'scan.accepted' &&
        (round.kind !== 'loans' || round.mode === 'teacher' || !data.itemId));
      latestWorkflowScan = {id:round.id,kind:round.kind,personId:data.personId,
        itemId:data.itemId ?? data.loanItemId,pending,saved:type === 'session.closed' || data.loaned !== undefined};
    }
  }
}

async function loadHomeCatalog(client,signal) {
  if (page !== 'home' || !state?.session || catalog || homeCatalogRequested) return;
  homeCatalogRequested = true;
  try {
    const records = await client.request('catalog',undefined,signal);
    if (client === api && !signal?.aborted) useCatalog(records);
    else if (client === api) homeCatalogRequested = false;
  } catch {
    if (client === api && signal?.aborted) homeCatalogRequested = false;
  }
}

async function watch(client, connectionSignal) {
  let cursor = 0;
  let initialized = false;
  while (!connectionSignal.aborted && client === api) {
    await waitForEventPoll(!reachable ? 3000 : state?.session ? 300 : 2000);
    if (connectionSignal.aborted || client !== api) return;
    if (pollingPaused()) continue;
    await runBackground(async signal => {
      const stale = () => signal.aborted || connectionSignal.aborted || client !== api || pollingPaused();
      try {
        const feed = await client.request('events?after=' + cursor + '&snapshot=1',undefined,signal);
        if (stale()) return;
        const recovering = !reachable;
        if (!feed.events.length && !feed.reset) {
          if (recovering) {
            const wasActive = state.session;
            await refresh(client,false,signal);
            if (stale()) return;
            reachable = true;
            completeSessionRecovery(client);
            updateWorkConnection();
            if (page === 'home') await loadHomeCatalog(client,signal);
            if (stale()) return;
            if (page === 'home' || (['attendance','loans','inventory'].includes(page) && (wasActive || state.session))) render();
            else redrawEquipment?.();
          }
          cursor = feed.cursor;
          initialized = true;
          return;
        }
        const changed = feed.reset || feed.events.some(event => event.type === 'registry.changed');
        const wasActive = state?.session;
        if (feed.snapshot) {
          if (feed.snapshot.role !== state.role) throw new Error('PROFILE_MISMATCH');
          if (changed && catalog) {
            const records = await client.request('catalog',undefined,signal);
            if (stale()) return;
            useCatalog(records);
          }
          state = feed.snapshot;
        } else {
          await refresh(client,changed && Boolean(catalog),signal);
          if (stale()) return;
        }
        reachable = true;
        for (const event of feed.events) if (event.data) applyLoanChange(event.data);
        await loadHomeCatalog(client,signal);
        if (stale()) return;
        updateWorkConnection();
        const reconciled = completeSessionRecovery(client);
        rememberWorkflowScan(feed.events,state.session ?? wasActive ?? latestWorkflowScan);
        if (initialized && feed.events.some(event => event.type === 'scan.accepted')) rfidObserved = true;
        const rejection = feed.events.at(-1);
        if (initialized && wasActive && rejection?.type === 'scan.rejected') status(rejection.data.code,true);
        if (!reconciled && initialized && wasActive && !state.session && feed.events.some(event =>
          event.type === 'session.closed' && (!event.data?.id || event.data.id === wasActive.id))) status('saved');
        if (['reports','history'].includes(page) && !feed.reset &&
            !feed.events.some(event => ['registry.changed','session.closed'].includes(event.type))) {
          cursor = feed.cursor;
          initialized = true;
          return;
        }
        if (['home','connection','backup','history','reports'].includes(page) ||
            (['attendance','loans','inventory'].includes(page) && (wasActive || state.session))) await updateView(signal);
        else redrawEquipment?.();
        if (!stale()) {
          cursor = feed.cursor;
          initialized = true;
        }
      } catch {
        if (stale()) return;
        if (reachable) {
          reachable = false;
          if (page === 'home') render();
          else { updateWorkConnection(); redrawEquipment?.(); }
        }
      }
    });
  }
}
function setupLink() {
  if (location.protocol !== 'https:' && !['localhost','127.0.0.1'].includes(location.hostname)) return element('span');
  const link = element('a',t('wifiSetup'),'setup-link');
  link.href = 'https://192.168.4.1/setup';
  link.target = '_blank'; link.rel = 'noopener noreferrer';
  return panel(element('p',t('wifiSetupHint')),link);
}
async function useProfile(raw) {
  const profile = parseProfile(raw);
  if (!window.confirm(t('profileConfirm')+'\n'+profile.endpoint+'\n'+t(profile.role==='admin'?'roleAdmin':'roleTeacher'))) return;
  await connectProfile(profile);
}
function savedOperator() {
  return readRememberedOperator(localStorage.getItem(savedProfileKey));
}
async function activateConnection(client, current, restoreRoute = false) {
  eventLoop?.abort();
  wakeEventPoll?.();
  api?.close();
  catalog = catalogLoading = history = report = selectedRow = importPreview = loanAvailability = undefined;
  homeCatalogRequested = false;
  filter = {};
  historyScope = '';
  historyOffset = 0;
  api = client;
  state = current;
  sessionRecovery = undefined;
  reachable = true;
  rfidObserved = false;
  latestWorkflowScan = undefined;
  eventLoop = new AbortController();
  if (restoreRoute) await act(async () => { await loadHomeCatalog(client); await showRoute(page); });
  else if (page === 'home') { await loadHomeCatalog(client); render(); }
  else await navigate('home');
  if (api === client) {
    status('connected');
    void watch(client,eventLoop.signal);
  }
}
async function connectProfile(profile) {
  if (foregroundRequests !== 1 || state?.session || capture) throw new Error('PROFILE_ACTIVE');
  if (!profile) throw new Error('INVALID_PROFILE');
  const candidate = new HttpTransport(profile.endpoint,profile.credential);
  profileSwitching = true;
  if (!api && page === 'home') render();
  try {
    if (api) {
      const latest = await api.request('status');
      if (latest.session || capture) throw new Error('PROFILE_ACTIVE');
    }
    const current = navigator.onLine && profile === setupProfile && setupVerification && performance.now() - setupVerification.at < 5000
      ? setupVerification.current : await candidate.request('status');
    verifyProfile(profile,current);
    if (profile.role === 'operator') localStorage.setItem(savedProfileKey,rememberOperator(profile,current));
    await activateConnection(candidate,current);
  } catch (error) {
    candidate.close();
    throw error;
  } finally {
    profileSwitching = false;
    if (!api && page === 'home') render();
  }
}

async function reconnectOnLaunch() {
  const profile = savedOperator();
  if (!profile?.auto || pendingReconnect || api || foregroundRequests) return;
  const client = new HttpTransport(profile.endpoint,profile.credential);
  const attempt = {client,done:client.request('status')};
  pendingReconnect = attempt;
  render();
  try {
    const current = await attempt.done;
    if (pendingReconnect !== attempt) return;
    verifyProfile(profile,current);
    pendingReconnect = undefined;
    await activateConnection(client,current,true);
  } catch (error) {
    if (pendingReconnect !== attempt) return;
    pendingReconnect = undefined;
    client.close();
    render();
    status(error.message,true);
  }
}

async function explainSetupConnectionFailure(endpoint) {
  const probe = new HttpTransport(endpoint);
  try {
    await probe.request('status');
    return 'AUTH_CONNECTION_FAILED';
  } catch (error) {
    if (error.message === 'HTTP_431') return 'HTTP_431';
    if (error.message === 'UNAUTHORIZED') return 'AUTH_CONNECTION_FAILED';
    return 'CONNECTION_FAILED';
  } finally {
    probe.close();
  }
}
async function checkSetupProfile(profile) {
  const candidate = new HttpTransport(profile.endpoint,profile.credential);
  setupProof = 'checking';
  setupVerification = undefined;
  flash.hidden = true;
  render();
  try {
    const current = await candidate.request('status');
    verifyProfile(profile,current);
    if (profile === setupProfile) {
      setupVerification = {current,at:performance.now()};
      setupProof = 'verified';
    }
  } catch (error) {
    const code = error.message === 'CONNECTION_FAILED'
      ? navigator.onLine ? await explainSetupConnectionFailure(profile.endpoint) : 'WIFI_UNAVAILABLE'
      : error.message;
    if (profile === setupProfile) setupProof = code;
  } finally {
    candidate.close();
  }
  if (profile === setupProfile && page === 'setup') render();
}
function profileInputs(receive, cameraLabel) {
  const files = element('input');
  files.name = 'profile';
  files.type = 'file';
  files.accept = ['.campus-profile','.json',...qrImageTypes].join(',');
  files.required = true;
  const actions = element('div',undefined,'actions');
  const paste = button('pasteQr',async () => receive(await pasteQrImage()),'secondary');
  actions.append(button(cameraLabel,async () => {
    if (foregroundRequests !== 1) return;
    const raw = await scanQr(t(cameraLabel),t('setupCancelCamera'));
    if (raw !== null) await receive(raw);
  }),paste);
  const controls = element('div',undefined,'profile-inputs');
  controls.append(actions,form([labelled('profileOrImage',files)],'importProfile',async data => {
    const file = data.get('profile');
    if (qrImageTypes.includes(file?.type)) return receive(await scanQrImage(file));
    if (!file || !file.size || file.size > 16384) throw new Error('INVALID_PROFILE');
    await receive(await file.text());
  }));
  controls.addEventListener('paste',event => {
    const image = [...(event.clipboardData?.files ?? [])].find(file => qrImageTypes.includes(file.type));
    if (!image) return;
    event.preventDefault();
    void act(async () => receive(await scanQrImage(image)));
  });
  return controls;
}
function caGuide(profile) {
  const platform = element('select');
  for (const key of ['',...platforms]) {
    const option = element('option',t(key || 'setupSelectOS'));
    option.value = key;
    platform.append(option);
  }
  platform.value = setupPlatform;
  platform.addEventListener('change',() => {
    setupPlatform = platform.value;
    render();
    screen.querySelector('select').focus({preventScroll:true});
  });
  const guide = element('div');
  guide.append(button('setupDownloadCA',() => {
    download(certificateBytes(profile.certificate),'campus-rfid-ca.cer','application/pkix-cert');
  },'secondary'),labelled('setupOS',platform));
  if (setupPlatform) {
    const figure = element('figure',undefined,'setup-illustration '+setupPlatform);
    const caption = element('figcaption');
    caption.append(uiIcon('settings'),element('span',t(setupPlatform)));
    const steps = element('ol',undefined,'setup-steps');
    for (const step of copy[setupPlatform+'Steps'][language === 'en' ? 1 : 0]) steps.append(element('li',step));
    figure.append(caption,steps);
    guide.append(figure);
  }
  guide.append(element('p',t('setupResume'),'muted'));
  return guide;
}
function firstSetup() {
  const receive = async raw => {
    if (page !== 'setup' || foregroundRequests !== 1) return;
    const profile = parseProfile(raw);
    if (!window.confirm(t('profileConfirm')+'\n'+profile.endpoint+'\n'+t(profile.role==='admin'?'roleAdmin':'roleTeacher'))) return;
    setupProfile = profile;
    await checkSetupProfile(profile);
  };
  const profile = setupProfile;
  const actions = panel(element('h2',t('setupStepProfile')),profileInputs(receive,'setupScan'));
  const verification = panel(element('h2',t('setupStepCA')));
  const body = element('div',undefined,'setup-grid');
  body.append(actions,verification);

  if (!profile) {
    verification.append(element('p',t('setupVerifyFirst'),'muted'));
  } else if (setupProof === 'checking') {
    verification.append(element('p',t('setupChecking'),'muted'));
  } else if (setupProof === 'verified') {
    verification.append(element('p',t('setupVerified')));
  } else {
    verification.append(element('p',t(setupProof),'muted'));
    if (setupProof === 'CONNECTION_FAILED') verification.append(caGuide(profile));
    verification.append(button('setupRetry',() => checkSetupProfile(profile),'secondary'));
  }

  const advanced = element('details',undefined,'setup-help');
  advanced.append(element('summary',t('setupAdvanced')),
    form([input('caUrl','setupCAUrl','','url')],'setupDownloadCA',async data => {
      const url = new URL(data.get('caUrl'));
      if (url.protocol !== 'https:' || url.username || url.password) throw new Error('INVALID_ENDPOINT');
      window.open(url.href,'_blank','noopener,noreferrer');
    }),element('p',t('setupTroubleshoot'),'muted'));
  verification.append(advanced);

  if (profile && setupProof === 'verified') {
    const endpoint = input('hostname','endpoint',profile.endpoint,'url');
    const token = input('token','credential',profile.credential,'password');
    for (const field of [endpoint,token]) field.querySelector('input').readOnly = true;
    advanced.append(endpoint,token);
    body.append(panel(element('h2',t('setupStepConnect')),
      element('p',t(profile.role === 'admin' ? 'roleAdmin' : 'roleTeacher'),'role-badge'),
      ...(profile.role === 'operator' ? [element('p',t('profileRememberHint'),'muted')] : []),
      form([],'connect',() => connectProfile(profile))));
  }
  actions.append(button('settings',() => navigate('connection'),'secondary'));
  return body;
}
function savedProfileControls() {
  const saved = savedOperator();
  if (!saved) return document.createDocumentFragment();
  return panel(
    ...(!api || state.role !== 'operator' || api.endpoint !== saved.endpoint || api.credential !== saved.credential
      ? [button('profileReconnect',() => connectProfile(saved))]
      : []),
    button('profileForget',() => {
      localStorage.removeItem(savedProfileKey);
      render();
      status('profileForgotten');
    },'secondary'),
  );
}

function connectionAdvanced(...content) {
  const details = element('details',undefined,'setup-help');
  details.append(element('summary',t('setupAdvanced')),...content);
  if (localStorage.getItem(legacyProfileKey)) {
    details.append(element('p',t('legacyProfileHint'),'muted'),button('legacyProfileForget',() => {
      localStorage.removeItem(legacyProfileKey);
      render();
    },'secondary'));
  }
  return details;
}
function profileControls() {
  return panel(element('p',t('profileHint'),'muted'),profileInputs(useProfile,'scanQr'));
}
function updateInstallControl(control = document.querySelector('#pwa-install')) {
  if (!control) return;
  control.hidden = installedInTab || installedMode.matches || navigator.standalone === true;
  const [trigger,help] = control.children;
  trigger.disabled = installing;
  trigger.setAttribute('aria-expanded',String(showInstallHelp));
  help.hidden = !showInstallHelp;
}
function installationControls() {
  const control = element('div',undefined,'install-control');
  control.id = 'pwa-install';
  const platform = detectPlatform(navigator);
  const helpKey = {android:'installAndroid',ios:'installApple',ipados:'installApple',windows:'installWindows'}[platform];
  const help = element('p',t(helpKey ?? 'installOther'),'muted');
  help.id = 'pwa-install-help';
  const trigger = element('button',t('installCampus'),'secondary');
  trigger.type = 'button';
  trigger.setAttribute('aria-controls',help.id);
  trigger.addEventListener('click',async () => {
    const prompt = installPrompt;
    if (!prompt) {
      showInstallHelp = !showInstallHelp;
      updateInstallControl();
      return;
    }
    installPrompt = undefined;
    installing = true;
    showInstallHelp = false;
    updateInstallControl();
    try { await prompt.prompt(); }
    catch { showInstallHelp = true; }
    finally {
      installing = false;
      updateInstallControl();
    }
  });
  control.append(trigger,help);
  updateInstallControl(control);
  return control;
}
function connection() {
  const setup = () => button('setupStart',() => navigate('setup'),'secondary');
  if (api) return panel(
    element('h2',t('connected')),
    setup(),installationControls(),profileControls(),savedProfileControls(),
    ...(state.role === 'admin' && state.capabilities?.includes('wifi-recovery') ? [button('wifiRecovery',async () => {
      await api.request('provision/recover',{}); status('wifiRecoveryHint');
    },'secondary')] : []),
    ...(state.role === 'admin' && state.capabilities?.includes('wifi-forget') ? [button('wifiForget',async () => {
      if (!confirm(t('wifiForgetConfirm'))) return;
      await api.request('provision/forget-wifi',{confirm:true});
      status('wifiForgetScheduled');
    },'secondary')] : []),
    ...(state.role === 'admin' && state.device.clockValid === false && state.capabilities?.includes('clock-bootstrap') ?
      [button('setClock',async () => {
        await api.request('clock',{epoch:Math.floor(Date.now()/1000)}); await refresh(); render();
      },'secondary')] : []),
    connectionAdvanced(
      element('p',state.device.hostname + ' · ' + state.device.ip),
      ...(state.device.loanAuthority ? [element('p',t('loanAuthority')+' · '+state.device.loanAuthority)] : []),
      element('p',t('storage')+' · '+state.storage.bytes+' / '+state.storage.limit+' B','muted'),
    ),
    setupLink(),connectionActions());
  const suggested = ['127.0.0.1','localhost','[::1]'].includes(location.hostname) ? location.origin : '';
  return panel(setup(),installationControls(),profileControls(),savedProfileControls(),setupLink(),
    connectionAdvanced(element('p',t('hint'),'muted'),form([
      input('endpoint','endpoint',suggested,'url'), input('credential','credential','','password'),
    ],'connect',async data => {
      const candidate = new HttpTransport(data.get('endpoint'),data.get('credential'));
      try {
        const current = await candidate.request('status');
        if (!['admin','operator'].includes(current.role)) throw new Error('PROFILE_MISMATCH');
        await activateConnection(candidate,current);
      } catch (error) {
        candidate.close();
        throw error;
      }
    })));
}
function connectionActions() {
  const actions = element('div',undefined,'actions session-actions');
  actions.append(button('backup',() => navigate('backup'),'secondary'),button('disconnect', async () => {
      const saved = savedOperator();
      if (saved?.auto) {
        const {endpoint,credential} = saved;
        localStorage.setItem(savedProfileKey,JSON.stringify({endpoint,credential,auto:false}));
      }
      await cancelCapture();
      eventLoop?.abort(); wakeEventPoll?.(); api.close(); catalogLoading = undefined;
      api = state = catalog = history = report = selectedRow = loanAvailability = undefined;
      homeCatalogRequested = false;
      sessionRecovery = undefined;
      latestWorkflowScan = undefined; reachable = false;
      filter = {}; historyScope = ''; historyOffset = 0; importPreview = undefined;
      flash.hidden = true; render();
    },'secondary'));
  return actions;
}
function chooseCategory(value) {
  if (!options('categories').some(([id]) => id === value)) return;
  lastCategory = value;
  localStorage.setItem(lastCategoryKey,value);
}

function attendanceCounts(inCount,outCount) {
  const counts = element('div',undefined,'actions attendance-counts');
  for (const [key,count] of [['check-in',inCount],['check-out',outCount]]) {
    const metric = element('span',undefined,'count-icon');
    metric.append(uiIcon(key),element('span',t(key === 'check-in' ? 'checkIn' : 'checkOut')+' · '+(count ?? '—')));
    counts.append(metric);
  }
  return counts;
}

function scanFeedback(scan) {
  if (!scan) return document.createDocumentFragment();
  const tone = scan.error ? 'problem' : scan.pending ? 'waiting' : 'ready';
  const result = element('div',undefined,'scan-feedback '+tone);
  result.setAttribute('role','status');
  result.append(uiIcon('rfid'),element('strong',t(scan.error ? 'scanFailed' : scan.pending ?
    'scanPending' : scan.saved ? 'scanSaved' : 'scanOk')));
  if (scan.error) result.append(element('span',errorText(scan.error),'scan-name'));
  else {
    const names = [scan.personId && displayName('people',scan.personId),
      scan.itemId && displayName('items',scan.itemId)].filter(Boolean);
    if (names.length) result.append(element('span',names.join(' / '),'scan-name'));
  }
  return result;
}

async function showLoanDetails(item) {
  if (!reachable) throw new Error('CONNECTION_FAILED');
  const client = api;
  const loan = await client.request('loan?'+new URLSearchParams({itemId:item.id}));
  if (client !== api || page !== 'loans') return;
  const dialog = element('dialog',undefined,'leave-dialog loan-detail');
  const heading = element('h2',rowName(item));
  heading.id = 'loan-detail-title';
  dialog.setAttribute('aria-labelledby',heading.id);
  const close = element('button',t('closeDetails'),'secondary');
  close.type = 'button';
  close.addEventListener('click',() => dialog.close());
  dialog.addEventListener('close',() => dialog.remove(),{once:true});
  dialog.append(heading,element('p',t('equipmentLoaned')),
    element('p',t('borrowerName')+' · '+(loan.personId ? displayName('people',loan.personId) : t('healthUnknown'))),
    element('p',t('approver')+' · '+(loan.teacherId ? displayName('people',loan.teacherId) : t('approverUnknown'))),
    element('p',t('borrowedAt')+' · '+(knownDate(loan.at) ? prettyDate(loan.at) : t('healthUnknown'))),close);
  document.body.append(dialog);
  dialog.showModal();
}

const equipmentTones = {equipmentAvailable:'ready',equipmentLoaned:'problem',equipmentDamaged:'waiting',
  equipmentUnknown:'unknown', inventoryFound:'ready',inventoryMissing:'problem'};
const equipmentPageSize = 48;

function equipmentTile(item,key,canOpen,loaned) {
  const card = canOpen ? button('equipmentLoaned',() => showLoanDetails(item),'equipment-tile') :
    element('div',undefined,'equipment-tile');
  const mark = element('span',undefined,'health-dot '+equipmentTones[key]);
  mark.setAttribute('aria-hidden','true');
  card.replaceChildren(uiIcon('equipment'),element('strong',rowName(item) ?? item.id),
    mark,element('span',t(key)+(loaned && key === 'equipmentDamaged' ? ' · '+t('equipmentLoaned') : '')));
  return card;
}

function equipmentBoard(kind,category,session) {
  const board = element('section',undefined,'equipment-board');
  const results = element('div');
  if (kind === 'loans') {
    const search = input('equipmentSearch','equipmentSearch',equipmentQuery,'search',true);
    const field = search.querySelector('input');
    field.dataset.equipmentSearch = '';
    field.addEventListener('input',() => {
      equipmentQuery = field.value;
      equipmentPage.loans = 0;
      draw();
    });
    board.append(element('h2',t('equipmentStatus')),search);
  }
  board.append(results);
  function draw() {
    const live = reachable && !sessionRecovery;
    const snapshot = live && loanAvailability && loanAvailability.revision === state?.loanRevision ? loanAvailability.ids : undefined;
    const inventory = kind === 'inventory';
    const expected = inventory ? session?.expected ?? [] : undefined;
    const missing = new Set(session?.missing);
    const items = inventory ? expected.map(id => catalogRow('items',id) ?? {id}) :
      (catalog?.items ?? []).filter(row => row.categoryId === category() && row.active !== false && !row.deleted);
    const totals = new Map((inventory ? ['inventoryFound','inventoryMissing','equipmentUnknown'] :
      ['equipmentAvailable','equipmentLoaned','equipmentDamaged','equipmentUnknown']).map(key => [key,0]));
    const search = equipmentQuery.trim().toLocaleLowerCase();
    const visible = [];
    for (const item of items) {
      const loaned = snapshot?.has(item.id);
      const key = inventory ? (!live || !Array.isArray(session?.missing) ? 'equipmentUnknown' :
        missing.has(item.id) ? 'inventoryMissing' : 'inventoryFound') :
        !live ? 'equipmentUnknown' : item.condition === 'damaged' ? 'equipmentDamaged' :
          loaned ? 'equipmentLoaned' : snapshot && item.condition === 'ok' ? 'equipmentAvailable' : 'equipmentUnknown';
      totals.set(key,totals.get(key)+1);
      if (inventory || !search || [item.id,item.name,item.nameEn].some(value => value?.toLocaleLowerCase().includes(search))) {
        visible.push({item,key,loaned});
      }
    }
    const summary = element('div',undefined,'actions equipment-summary');
    if (inventory) {
      const found = live && Array.isArray(session?.missing) ? totals.get('inventoryFound') : undefined;
      const percent = found === undefined ? undefined : items.length ? Math.round(100*found/items.length) : 0;
      summary.append(element('strong',t('found')+' · '+(found ?? '—')+' / '+items.length+' · '+(percent === undefined ? '—' : percent+'%')));
      const progress = element('progress');
      progress.max = items.length || 1;
      if (found !== undefined) progress.value = found;
      progress.setAttribute('aria-label',t('inventoryProgress'));
      summary.append(progress);
    } else {
      for (const [key,count] of totals) summary.append(element('span',t(key)+' · '+count));
      if (live && !snapshot && Number.isSafeInteger(state?.loanRevision)) summary.append(button('refreshEquipment',async () => {
        const client = api;
        const records = await client.request('catalog');
        if (client === api) { useCatalog(records); draw(); }
      },'secondary'));
    }
    const grid = element('div',undefined,'equipment-grid');
    const offset = Math.min(equipmentPage[kind],Math.max(0,Math.floor((visible.length-1)/equipmentPageSize)*equipmentPageSize));
    equipmentPage[kind] = offset;
    for (const {item,key,loaned} of visible.slice(offset,offset+equipmentPageSize)) {
      grid.append(equipmentTile(item,key,Boolean(loaned),loaned));
    }
    const paging = element('div',undefined,'actions equipment-paging');
    const pagingButton = (label,next) => {
      const control = element('button',t(label),'secondary');
      control.type = 'button';
      control.addEventListener('click',() => { equipmentPage[kind] = next; draw(); });
      return control;
    };
    if (offset) paging.append(pagingButton('previousItems',offset-equipmentPageSize));
    if (offset+equipmentPageSize < visible.length) paging.append(pagingButton('nextItems',offset+equipmentPageSize));
    results.replaceChildren(summary,visible.length ? grid : empty(),paging);
  }
  redrawEquipment = draw;
  draw();
  return board;
}

function workflows(kind) {
  const session = state.session;
  if (session && session.kind !== kind) {
    return panel(element('p',t('activeRound')+' · '+t(session.kind)),
      button('resumeRound',() => navigate(session.kind)));
  }
  const scan = latestWorkflowScan?.kind === kind && (!session || latestWorkflowScan.id === session.id)
    ? latestWorkflowScan : undefined;
  const latest = scanFeedback(scan);
  if (!session) {
    const categories = options('categories');
    const categoryField = kind === 'attendance' ? undefined : select('categoryId','category',categories,
      categories.some(([id]) => id === lastCategory) ? lastCategory : categories[0]?.[0]);
    const fields = kind === 'attendance'
      ? [select('subjectId','subject',options('subjects')),select('action','action',choices(['in','out'])),
          input('occurrence','occurrence'),input('startsAt','starts','','datetime-local')]
      : [categoryField];
    if (kind === 'loans') fields.push(select('mode','borrower',choices(['teacher','student'])),
      select('action','action',choices(['borrow','return'])));
    const prepare = form(fields,'prepare',data => {
      const value = {...Object.fromEntries(data),kind};
      if (value.startsAt) value.startsAt = new Date(value.startsAt).toISOString();
      if (value.categoryId) chooseCategory(value.categoryId);
      return sessionAction('start',value);
    });
    prepare.dataset.sessionStart = '';
    prepare.querySelector('button[type="submit"]').dataset.sessionWrite = '';
    const category = categoryField?.querySelector('select');
    if (category) category.addEventListener('change',() => {
      chooseCategory(category.value);
      equipmentPage[kind] = 0;
      redrawEquipment?.();
    });
    return panel(latest,prepare,...(kind === 'loans' ? [equipmentBoard('loans',() => category.value)] : []));
  }
  const awaiting = session.stage === 'await_teacher';
  const prompt = awaiting ? 'scanTeacher' : kind === 'attendance' ? 'scanStudents' :
    session.mode === 'student' ? 'scanLoans' : 'scanItems';
  const count = session.recordCount ?? (Array.isArray(session.records) ? session.records.length : undefined);
  const parts = [element('p',t('activeRound')+' · '+t(kind)),element('h2',t(prompt)),
    element('p',t('count')+' · '+(count ?? '—')),latest];
  if (session.teacherId) parts.push(element('p',t('teacher')+' · '+displayName('people',session.teacherId)));
  if (session.borrowerId) parts.push(element('p',t('borrowerName')+' · '+displayName('people',session.borrowerId)));
  if (kind === 'attendance') parts.push(attendanceCounts(session.action === 'in' ? count : undefined,
    session.action === 'out' ? count : undefined));
  if (!awaiting && (kind === 'attendance' || session.mode === 'student')) parts.push(element('p',t('closeWithTeacher'),'muted'));
  if (session.pendingItemId) parts.push(element('p',displayName('items',session.pendingItemId)));
  const loanAuthority = state.device.loanAuthority == null || state.device.loanAuthority === state.device.id;
  const canCancelLoan = kind === 'loans' && loanAuthority && session.stage === 'active' && count === 0 &&
    ['teacher','student'].includes(session.mode) &&
    state.capabilities?.includes('loan-draft-cancel');
  const actions = element('div',undefined,'actions session-actions');
  if (awaiting || canCancelLoan) {
    const cancel = button(canCancelLoan ? 'cancelLoanDraft' : 'cancel',() => {
      if (canCancelLoan && !window.confirm(t('cancelLoanPrompt'))) return;
      return sessionAction('cancel',{id:session.id});
    },'secondary');
    cancel.dataset.sessionWrite = '';
    actions.append(cancel);
  }
  if (!awaiting && (kind === 'inventory' || (kind === 'loans' && loanAuthority &&
      session.mode === 'teacher' && session.pendingItemId))) {
    const save = button(kind === 'loans' ? 'saveLoan' : 'confirm',() => sessionAction('confirm',{id:session.id}));
    save.dataset.sessionWrite = '';
    actions.append(save);
  }
  if (actions.childElementCount) parts.push(actions);
  if (state.simulator && state.role === 'admin') {
    const simulate = form([input('uid','uid')],'scan',async data => {
      if (sessionRecovery) return false;
      const result = await api.request('sim/scan',{uid:data.get('uid')});
      if (result.closed?.teacherId) latestWorkflowScan = {id:session.id,kind,personId:result.closed.teacherId,saved:true};
      await refresh(); render();
      if (result.transactionId) status('saved');
      else screen.querySelector('[name=uid]')?.focus();
    });
    simulate.querySelector('button[type="submit"]').dataset.sessionWrite = '';
    parts.push(element('h2',t('demo')),simulate);
  }
  if (kind === 'inventory') parts.push(equipmentBoard('inventory',null,session));
  if (kind === 'loans') parts.push(equipmentBoard('loans',() => session.categoryId));
  return panel(...parts);
}
let capture;
async function cancelCapture(current = capture) {
  if (!current) return;
  if (capture === current) capture = undefined;
  try { await current.client.request('rfid/capture/cancel',{key:current.key}); }
  catch { /* The reader expires disconnected captures. */ }
}
async function waitForCapture(current) {
  while (capture === current && current.state.phase === 'waiting') {
    await delay(650);
    if (capture !== current) return;
    if (foregroundRequests || document.hidden) continue;
    let failed = false;
    await runBackground(async signal => {
      try {
        const next = await current.client.request('rfid/capture/status',{key:current.key},signal);
        if (signal.aborted || capture !== current || foregroundRequests) return;
        const changed = next.phase !== current.state.phase;
        current.state = next;
        if (changed) render();
      } catch (error) {
        if (signal.aborted || capture !== current || foregroundRequests) return;
        if (error.message === 'CAPTURE_NOT_FOUND') {
          capture = undefined; render(); status('captureExpired'); return;
        }
        failed = true;
      }
    });
    if (failed) await delay(2000);
  }
}
async function confirmCapture(current) {
  let result;
  try { result = await current.client.request('rfid/capture/confirm',{key:current.key}); }
  catch (error) {
    if (error.message !== 'CONNECTION_FAILED') throw error;
    try { result = await current.client.request('rfid/capture/status',{key:current.key}); }
    catch { throw new Error('CAPTURE_UNCERTAIN'); }
  }
  if (result.phase !== 'saved') throw new Error('CAPTURE_UNCERTAIN');
  if (capture === current) capture = undefined;
  await refresh(current.client,true);
  if (api === current.client) { render(); status('saved'); }
}
function enrolment(target, row) {
  const title = element('h2',t(target === 'cards' ? 'enrolCard' : 'enrolTag'));
  if (!capture) {
    const fields = target === 'cards'
      ? [select('personId','personId',options('people'),row?.personId)]
      : [
        input('id','id',row?.id ?? ''), input('name','name',row?.name ?? ''),
        select('categoryId','category',options('categories'),row?.categoryId),
        select('condition','condition',choices(['ok','damaged']),row?.condition),
      ];
    return panel(title,form(fields,target === 'cards' ? 'enrolScanCard' : 'enrolScanTag',async data => {
      const client = api;
      const key = Array.from(crypto.getRandomValues(new Uint8Array(16)),byte => byte.toString(16).padStart(2,'0')).join('');
      const record = Object.fromEntries(data);
      const state = await client.request('rfid/capture/start',{key,entity:target,record});
      const current = {client,key,state,label:target === 'cards' ? displayName('people',record.personId) : record.name};
      if (api !== client || page !== 'registry' || entity !== target) {
        await cancelCapture(current); return;
      }
      capture = current; render(); void waitForCapture(current);
    }));
  }
  const current = capture;
  return panel(title,element('p',current.label),
    ...(current.state.phase === 'captured' ? [
      element('strong',t('uid')+' · '+current.state.uid),element('p',t('enrolPreview')),
      button('enrolConfirm',() => confirmCapture(current)),
    ] : [element('p',t(current.state.reason || 'enrolPresent'))]),
    button('cancel',async () => { await cancelCapture(current); render(); },'secondary'));
}
function registry() {
  const enabled = state.role === 'admin' ? ['people','cards','subjects','items','categories'] : ['subjects'];
  if (!enabled.includes(entity)) entity = 'subjects';
  const tabs = element('div',undefined,'actions');
  for (const type of enabled) tabs.append(button(type,async () => {
    if (entity !== type) await cancelCapture();
    entity = type; selectedRow = undefined; importPreview = undefined; render();
  },entity === type ? '' : 'secondary'));
  const row = selectedRow;
  const fields = [input('id',entity === 'cards' ? 'uid' : 'id',row?.id ?? '')];
  if (entity !== 'cards') fields.push(input('name','name',row?.name ?? '', 'text', true));
  if (entity === 'people') fields.push(select('role','role',choices(['student','teacher']),row?.role));
  if (entity === 'cards') fields.push(select('personId','personId',options('people'),row?.personId));
  if (entity === 'categories') fields.push(input('nameEn','nameEn',row?.nameEn ?? '', 'text', true));
  if (entity === 'items') fields.push(input('uid','uid',row?.uid ?? '', 'text', true),
    select('categoryId','category',options('categories'),row?.categoryId),
    select('condition','condition',choices(['ok','damaged']),row?.condition));
  if (entity === 'subjects') fields.push(select('kind','kind',choices(['course','activity']),row?.kind),
    input('year','year',row?.year ?? '', 'number', true),
    select('term','term',['1','2','3'].map(value => [value,value]),String(row?.term ?? '1')),
    select('roster','roster',options('people',person => person.role === 'student'),row?.roster ?? [],true));
  if (state.role === 'admin') fields.push(select('operation','operation',
    choices(entity === 'cards' && state.capabilities?.includes('card-lifecycle') ?
      ['save','suspend','delete','revoke'] : ['save','suspend','delete']),'save'));
  const edit = form(fields,'apply',async data => {
    const input = {...Object.fromEntries(data),operation:data.get('operation') ?? 'save'};
    if (!input.nameEn) delete input.nameEn;
    if (entity === 'subjects') {
      Object.assign(input,{year:Number(input.year),term:Number(input.term),roster:data.getAll('roster')});
    }
    await api.request('registry/'+entity,input);
    selectedRow = undefined;
    await refresh(api,true); render(); status('saved');
  });
  const rows = (catalog?.[entity] ?? []).filter(record => !record.deleted).map(record => [
    record.id,rowName(record) || displayName('people',record.personId),
    record.revoked ? t('revoked') : record.active === false ? t('suspend') : '—',button('edit',() => {
      selectedRow = record; render(); screen.querySelector('[name=id]')?.focus();
    },'secondary'),
  ]);
  const extra = [];
  if (state.role === 'admin' && state.capabilities?.includes('bulk-import') && ['people','items'].includes(entity)) {
    extra.push(importView(entity === 'people' ? 'students' : 'assets'));
  }
  if (state.role === 'admin' && entity === 'cards' && state.capabilities?.includes('card-lifecycle')) {
    extra.push(element('h2',t('replaceCard')),form([input('oldUid','oldUid',row?.id ?? ''),input('newUid','newUid')],'replaceCard',async data => {
      await api.request('registry/cards/replace',Object.fromEntries(data));
      selectedRow = undefined; await refresh(api,true); render(); status('saved');
    }));
  }
  const canCapture = state.role === 'admin' && state.capabilities?.includes('rfid-capture') && ['cards','items'].includes(entity);
  return panel(tabs,element('h2',t(entity)),...(canCapture ? [enrolment(entity,row)] : []),edit,...extra,table(['id','name','operation','edit'],rows));
}
function importView(kind) {
  const file = element('input');
  file.name = 'workbook';
  file.type = 'file';
  file.accept = '.xlsx';
  file.required = true;
  const parts = [
    element('h2',t(kind === 'students' ? 'studentImport' : 'assetImport')),
    button('downloadTemplate',() => download(template(kind),kind+'-template.xlsx',xlsxType),'secondary'),
    form([labelled('spreadsheetFile',file)],'previewImport',async data => {
      const file = data.get('workbook');
      if (!file || file.size > 2 * 1024 * 1024) throw new Error('INVALID_WORKBOOK');
      const bytes = new Uint8Array(await file.arrayBuffer());
      const rows = importWorkbook(bytes,kind);
      const preview = await api.request('registry/import/preview',{entity:kind,rows});
      importPreview = {entity:kind,rows,preview};
      render();
    }),
  ];
  if (importPreview?.entity === kind) {
    const {preview,rows} = importPreview;
    parts.push(element('p',t('rowsValidated')+' · '+preview.rows.length+' / '+rows.length));
    if (preview.issues.length) parts.push(table(['importRow','problem'],preview.issues.map(row => [row.row,t(row.code)])));
    if (preview.rows.length) parts.push(table(['id','name','uid'],preview.rows.map(({row,card}) =>
      [row.id,row.name,row.uid ?? card?.id ?? '—'])));
    if (preview.valid) parts.push(button('commitImport',async () => {
      await api.request('registry/import/commit',{entity:kind,rows,revision:preview.revision});
      importPreview = undefined; await refresh(api,true); render(); status('saved');
    }));
  }
  return panel(...parts);
}
function historyView() {
  const choices = [['',t('allHistory')],
    ...options('people').map(([id,label]) => ['personId:'+id,label+' · '+id]),
    ...options('items').map(([id,label]) => ['itemId:'+id,label+' · '+id])];
  const scope = select('scope','historyScope',choices,historyScope);
  scope.querySelector('select').required = false;
  const lookup = form([scope],'filter',async data => {
    historyScope = data.get('scope'); historyOffset = 0; await updateView();
  });
  const scans = historyScope ? (history?.history ?? []).flatMap(round => round.records.map(row => [
    t(round.kind), displayName('people',row.personId),displayName('items',row.itemId),prettyDate(row.at),
  ])) : [];
  const args = [
    lookup,
    table(['kind','action','teacher','count','closedAt'],(history?.history ?? []).slice().reverse().map(row => [
      t(row.kind), row.action ? t(row.action) : '—',displayName('people',row.teacherId),row.recordCount ?? row.records.length,prettyDate(row.closedAt),
    ])),
    ...(historyScope ? [table(['kind','name','items','checkIn'],scans)] : []),
    ...(history?.nextOffset != null ? [button('nextHistory',async () => {
      historyOffset = history.nextOffset; await updateView();
    },'secondary')] : []),
    element('h2',t('outstanding')),table(['items','borrower','checkIn'],(history?.loans ?? []).map(row => [
      displayName('items',row.itemId),displayName('people',row.personId),prettyDate(row.at),
    ]))];
  return panel(...args);
}
function reportView() {
  const filters = form([input('year','year',filter.year ?? '', 'number',true),
    input('term','term',filter.term ?? '', 'number',true)],'filter',async data => {
    filter = Object.fromEntries([...data].filter(([,value]) => value));
    await updateView();
  });
  const rows = (report?.attendance ?? []).flatMap(round => [
    ...round.present.map(row => [round.subjectName,round.occurrence,row.name,row.late ? t('late') : t('present'),
      prettyDate(row.at),prettyDate(row.out),row.durationSeconds == null ? '—' : (row.durationSeconds / 60).toFixed(1),round.roundId ?? '—']),
    ...round.absent.map(id => [round.subjectName,round.occurrence,displayName('people',id),t('absent'),'—','—','—',round.roundId ?? '—']),
  ]);
  const exportRows = [[...['type','subject','reportOccurrence','name','recordStatus','checkIn','checkOut','minutes','reportRoundId'].map(t)],
    ...rows.map(row => [t('attendance'),...row]),
    ...(report?.unmatchedExits ?? []).map(row => [t('unmatched'),displayName('subjects',row.subjectId),row.occurrence,
      displayName('people',row.personId),'—','—',prettyDate(row.at),'—',row.roundId ?? '—']),
    ...(report?.activityHours ?? []).map(row => [t('hours'),'—','—',displayName('people',row.personId),
      '—','—','—',row.hours.toFixed(2),'—']),
  ];
  const exports = element('div',undefined,'actions');
  exports.append(button('exportXlsx',() => download(workbook(exportRows),'campus-rfid-report.xlsx',xlsxType),'secondary'),
    button('exportPdf',async () => download(await reportPdf(t('reports'),exportRows),'campus-rfid-report.pdf','application/pdf'),'secondary'));
  return panel(filters,attendanceCounts(report?.checkInCount,report?.checkOutCount),exports,
    table(['subject','occurrence','name','role','checkIn','checkOut','minutes'],rows.map(row => row.slice(0,-1))),
    element('h2',t('unmatched')),table(['subject','occurrence','name','checkOut'],(report?.unmatchedExits ?? []).map(row => [
      displayName('subjects',row.subjectId),row.occurrence,displayName('people',row.personId),prettyDate(row.at),
    ])),
    element('h2',t('hours')),table(['name','hours'],(report?.activityHours ?? []).map(row => [
      displayName('people',row.personId),row.hours.toFixed(2),
    ])));
}
function backup() {
  const counts = element('div',undefined,'metrics');
  counts.append(element('p',t('pending')+' · '+state.sync.pending),element('p',t('acknowledged')+' · '+state.sync.acknowledged));
  return panel(counts,backupTimestamp(),button('retry',async () => {
    const result = await api.request('sync/retry',{}); await refresh(); render();
    status(result.error ?? (result.pending ? 'BACKUP_PENDING' : 'acknowledged'),Boolean(result.error || result.pending));
  }));
}
function backupTimestamp() {
  const last = state?.sync?.lastAcknowledgedAt;
  return element('p',t('lastBackup')+' · '+(knownDate(last) ? prettyDate(last) : t('timeUnknown')),'muted');
}
function decoratedButton(key, label, run, style, iconStyle) {
  const out = button(key,run,style);
  const icon = uiIcon(key === 'connection' ? 'settings' : key,iconStyle);
  out.replaceChildren(icon,element('span',t(label)));
  return out;
}
function stat(value, key) {
  const metric = element('div',undefined,'summary-metric');
  metric.append(element('strong',String(value)),element('span',t(key)));
  return metric;
}

function deviceHealth() {
  const list = element('ul',undefined,'device-health');
  const add = (name,value,tone = 'unknown') => {
    const item = element('li',undefined,'health-line');
    const dot = element('span',undefined,'health-dot '+tone);
    dot.setAttribute('aria-hidden','true');
    item.append(dot,element('strong',t(name)),element('span',t(value),'health-value'));
    list.append(item);
  };

  const connecting = pendingReconnect || (profileSwitching && !api);
  add('healthDevice',connecting ? 'reconnecting' : reachable ? 'connected' : 'offlineDevice',
    connecting ? 'waiting' : reachable ? 'ready' : 'problem');

  const device = reachable ? state?.device : undefined;
  if (device?.provisioning === 'softap') add('healthNetwork','healthWifiSetup','waiting');
  else if (device?.online === true) add('healthNetwork','connected','ready');
  else if (device?.online === false) add('healthNetwork','offlineDevice','problem');
  else add('healthNetwork','healthUnknown');

  if (reachable && (capture || state?.session)) add('healthReader','healthSession','waiting');
  else if (reachable && rfidObserved) add('healthReader','healthScanObserved','ready');
  else add('healthReader','healthUnknown');

  const sync = reachable ? state?.sync : undefined;
  const backupName = state?.simulator ? 'backup' : 'healthSheets';
  if (sync?.pending > 0) add(backupName,'pending','waiting');
  else if (sync?.pending === 0 && sync.acknowledged > 0) add(backupName,'healthBackupAcknowledged','ready');
  else if (sync?.pending === 0) add(backupName,'healthQueueEmpty');
  else add(backupName,'healthUnknown');
  return list;
}

function home() {
  const controls = element('div',undefined,'actions');
  controls.append(button(api ? 'deviceConnection' : 'setupStart',() => navigate(api ? 'connection' : 'setup'),'secondary'));
  if (!api && !pendingReconnect && !profileSwitching && savedOperator()?.auto) {
    controls.append(button('profileReconnect',() => connectProfile(savedOperator()),'secondary'));
  }
  const banner = panel(element('h2',t('deviceConnection')),
    ...(api || pendingReconnect ? [] : [element('p',t('connectFirst'),'muted')]), controls);
  banner.classList.add('banner');
  const body = element('div');
  const tiles = element('div',undefined,'tiles');
  for (const key of modules) tiles.append(decoratedButton(key,key,() => navigate(key),'tile '+key,'module-icon'));
  body.append(banner,deviceHealth());
  if (state?.session) {
    const session = state.session;
    const responsible = element('p',undefined,'count-icon');
    const teacher = reachable && session.teacherId ? rowName(catalogRow('people',session.teacherId)) : undefined;
    responsible.append(uiIcon('teacher'),element('span',t('teacher')+' · '+(teacher ?? t('healthUnknown'))));
    const resume = decoratedButton(session.kind,'resumeRound',() => navigate(session.kind),'secondary','button-icon');
    const kind = t(session.kind)+(session.action ? ' · '+t(session.action) : '');
    body.append(panel(element('h2',t('activeRound')+' · '+kind),responsible,
      element('p',t('count')+' · '+(reachable ? session.recordCount ?? session.records?.length ?? '—' : '—')),resume));
  }
  body.append(tiles);
  if (!api) { body.append(backupTimestamp()); return body; }
  const counts = element('div',undefined,'summary-grid');
  counts.append(stat(state.outstandingLoans ?? 0,'outstanding'),
    stat(state.sync.pending,'pending'),stat(state.sync.acknowledged,'acknowledged'));
  if (state.session) counts.append(stat(state.session.recordCount ?? state.session.records?.length ?? 0,'activeCount'));
  body.append(panel(element('h2',t('deviceSummary')),counts,backupTimestamp(),button('backup',() => navigate('backup'),'secondary')));
  return body;
}
function updateWorkConnection() {
  const mark = document.querySelector('#work-connection');
  if (!mark) return;
  mark.textContent = t(pendingReconnect || profileSwitching ? 'reconnecting' : reachable ? 'connected' :
    api ? 'connectionStale' : 'offlineDevice');
  mark.classList.toggle('stale',!reachable);
}
function render() {
  const activeSearch = document.activeElement?.hasAttribute('data-equipment-search') ? document.activeElement : null;
  const selection = activeSearch && [activeSearch.selectionStart,activeSearch.selectionEnd];
  redrawEquipment = undefined;
  document.documentElement.lang = language;
  document.querySelector('#language').textContent = language === 'th' ? 'English' : 'ไทย';
  const role = document.querySelector('#current-role');
  role.hidden = !api;
  role.textContent = api ? t(state.role === 'admin' ? 'roleAdmin' : 'roleTeacher') : '';
  const nav = document.querySelector('#nav');
  nav.replaceChildren(...['home',...modules,...pages.slice(1)].map(key => {
    const link = decoratedButton(key,key === 'connection' ? 'settings' : key,() => navigate(key),undefined,'nav-icon');
    if (modules.includes(key)) link.classList.add('desktop-module');
    if (key === page || key === 'connection' && ['backup','setup'].includes(page)) link.setAttribute('aria-current','page');
    return link;
  }));
  const view = {home,connection,setup:firstSetup,registry,history:historyView,reports:reportView,backup};
  let body;
  if (!api && !['home','connection','setup'].includes(page)) body = panel(element('p',t('connectFirst')),button('setupStart',() => navigate('setup')));
  else if (api && catalogPages.has(page) && !catalog) body = catalogLoading
    ? panel(element('p',t('catalogLoading')))
    : panel(button('catalogLoad',showPageData));
  else if (['attendance','loans','inventory'].includes(page)) body = workflows(page);
  else body = view[page]();
  const heading = element('h1',t(page === 'connection' ? 'settings' : page === 'setup' ? 'setupStart' : page));
  if (page === 'home') screen.replaceChildren(heading,body);
  else {
    const title = element('div',undefined,'page-heading');
    const back = element('button',undefined,'secondary page-back');
    back.type = 'button';
    const arrow = element('span','←');
    arrow.setAttribute('aria-hidden','true');
    back.append(arrow,element('span',t('back')));
    back.addEventListener('click',event => { if (event.detail <= 1) backWithinApp(); });
    const connectionMark = element('span',undefined,'work-connection');
    connectionMark.id = 'work-connection';
    connectionMark.setAttribute('role','status');
    title.append(back,heading,connectionMark);
    screen.replaceChildren(title,body);
  }
  updateSessionRecovery();
  updateWorkConnection();
  if (selection) {
    const search = screen.querySelector('[data-equipment-search]');
    search?.focus({preventScroll:true});
    search?.setSelectionRange(...selection);
  }
}
document.querySelector('#language').addEventListener('click',() => {
  language = language === 'th' ? 'en' : 'th';
  localStorage.setItem('campus-language',language);
  if (!flash.hidden) flash.textContent = flash.classList.contains('error') ? errorText(flash.dataset.message) : t(flash.dataset.message);
  render();
});
document.addEventListener('visibilitychange',() => {
  if (document.hidden) backgroundRequest?.controller.abort();
});
window.addEventListener('beforeinstallprompt',event => {
  event.preventDefault();
  installPrompt = event;
});
window.addEventListener('appinstalled',() => {
  installPrompt = undefined;
  installedInTab = true;
  updateInstallControl();
});
installedMode.addEventListener?.('change',() => updateInstallControl());
window.addEventListener('popstate',onBackOrForward);
window.addEventListener('pageshow',() => {
  clearTimeout(leaveTimer);
  leaving = false;
  if (routeEntry(browserHistory.state)?.route === 'exit') {
    traverse(1,() => { currentRoute = {route:'home',depth:1}; void showRoute('home'); });
  }
});
window.addEventListener('beforeunload',event => {
  if (!foregroundRequests && (leaving || !(state?.session || capture || hasDraft()))) return;
  event.preventDefault();
  event.returnValue = '';
});
document.addEventListener('click',event => {
  if (event.isTrusted) armHistory();
},{capture:true});
render();
void reconnectOnLaunch();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
