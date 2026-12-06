import {HttpTransport,ReaderLease} from './transport.js?v28';
import {isRegistryEpoch,readerCompatibility} from './compatibility.js?v28';
import {menuIcon,takeIcon,flyIcon,stopIconFlight,updateDock} from './menu-ui.js?v28';
import {forgetReportSnapshot,loadClientReport} from './report-data.js?v28';
import {parseProfile,verifyProfile,readRememberedOperator,rememberOperator} from './profile.js';
import {pasteQrImage,qrImageTypes,scanQr,scanQrImage} from './qr-camera.js';
import {certificateBytes,detectPlatform,platforms} from './setup.js';
import {copy} from './i18n.js?v28';
import {csv,download,importWorkbook,reportPdf,template,workbook} from './files.js?v28';
import {kicecReference} from './academic-reference.js?v28';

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
let routeRead;
let routeFlight;
let homeOrigin;
const dock = ['home','history','reports','connection'];
let resetRecovery;
const editedForms = new WeakSet();
const actionIcons = {
  scanQr:'qr', setupScan:'qr', connect:'esp32', setupStart:'wifi', backup:'backup',
  enrolScanCard:'rfid', enrolScanTag:'rfid', confirm:'confirm', confirmLocal:'confirm', saveLoan:'confirm', saveLoanLocal:'confirm',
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
let waitingLease;
let manualWaiting = false;
let standbyTimer;
let takeoverRequest;
const foregroundSettlers = new Set();
let launchMisses = 0;
const standbyNotice = document.createElement('div');
standbyNotice.className = 'reader-standby';
standbyNotice.hidden = true;
let state;
let sessionRecovery;
let lastLocalSave;
let launchRetry;
let registryUncertain;
let lastRegistryVerified;
let historyType = "attendance";
let reachable = false;
let reconnectProbe = false;
let epochUnverified = false;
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
let guidedSection = 'courses';
let guidedMode;
let personEnrolTarget;
let report;
let history;
let filter = {};
let historyScope = "";
let historyOffset = 0;
let importPreview;
const xlsxType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const screen = document.querySelector('#screen');
const flash = document.querySelector('#flash');
const flashMessage = document.querySelector('#flash-message');
const dismissFlash = document.querySelector('#dismiss-flash');
let toast;
let toastTimer;
function updateToast() {
  if (!toast) return;
  const {code,error,httpStatus,details,sticky} = toast;
  flashMessage.textContent = [error ? errorDetail(code,httpStatus) : t(code),
    ...details.map(([key,value]) => t(key)+' '+value)].join(' · ');
  flashMessage.setAttribute('aria-live',error ? 'assertive' : 'polite');
  dismissFlash.hidden = !sticky;
  dismissFlash.textContent = t('closeDetails');
}
dismissFlash.addEventListener('click',() => { flash.hidden = true; });
const recoveryNotice = document.createElement('div');
recoveryNotice.hidden = true;
screen.before(standbyNotice,recoveryNotice);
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
function errorDetail(code,httpStatus) {
  const suffix = Number.isInteger(httpStatus) ? ' · HTTP '+httpStatus : '';
  return /^[A-Z][A-Z0-9_]{1,63}$/.test(code) ? errorText(code)+' ('+code+suffix+')' : errorText(code);
}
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
function status(message, error = false, httpStatus, options = {}) {
  const code = message === 'CONNECTION_FAILED' && !navigator.onLine ? 'WIFI_UNAVAILABLE' : message;
  const details = options.details ?? [];
  const sticky = options.sticky ?? (error || code === 'continueCheckOut');
  const key = JSON.stringify([code,error,httpStatus,details]);
  if (!flash.hidden && toast?.key === key) return;
  clearTimeout(toastTimer);
  toast = {code,error,httpStatus,details,sticky,key};
  flash.dataset.message = code;
  flash.dataset.httpStatus = Number.isInteger(httpStatus) ? String(httpStatus) : '';
  flash.classList.toggle('error',error);
  flash.classList.toggle('warning',sticky && !error);
  flash.hidden = false;
  updateToast();
  if (!sticky) toastTimer = setTimeout(() => { flash.hidden = true; },options.duration ?? 3000);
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

function readerLease(endpoint) {
  const previous = [api?.lease,waitingLease].find(lease => lease?.endpoint === endpoint);
  if (previous) return previous;
  const lease = new ReaderLease(endpoint,async () => {
    if (api?.lease === lease) {
      routeRead?.abort();
      backgroundRequest?.controller.abort();
    }
    if (waitingLease === lease) pendingReconnect?.client.close();
    if (foregroundRequests && (api?.lease === lease || waitingLease === lease)) {
      await new Promise(resolve => { foregroundSettlers.add(resolve); });
    }
    if (api?.lease === lease) {
      await api.idle();
      reachable = false;
      history = report = historyCache = undefined;
      updateWorkConnection();
      redrawEquipment?.();
    }
    if (api?.lease === lease || waitingLease === lease) scheduleReaderClaim();
  });
  lease.endpoint = endpoint;
  return lease;
}

const selectedLease = () => manualWaiting ? waitingLease : api?.lease ?? waitingLease;
function requireReaderLease(client) {
  client.lease = readerLease(client.endpoint);
  client.readerAllowed = () => client.lease.active && (!client.lease.yielding || foregroundRequests > 0);
  return client.lease;
}

async function claimManualReader(lease) {
  if (!document.hidden && await lease.claim()) return;
  if (waitingLease && waitingLease !== lease) waitingLease.close();
  waitingLease = lease;
  manualWaiting = true;
  scheduleReaderClaim();
  throw new Error('READER_STANDBY');
}

function scheduleReaderClaim() {
  clearTimeout(standbyTimer);
  standbyTimer = setTimeout(claimVisibleReader,1800+Math.floor(Math.random()*500));
  updateStandbyNotice();
}

async function claimVisibleReader() {
  const lease = selectedLease();
  if (!lease || lease.active || document.hidden || !navigator.onLine || takeoverRequest) return;
  if (!await lease.claim()) { scheduleReaderClaim(); return; }
  if (lease !== selectedLease() || document.hidden) { if (lease !== selectedLease() || !foregroundRequests) void lease.yield(); return; }
  updateStandbyNotice();
  if (api?.lease === lease) wakeEventPoll?.();
  else if (!manualWaiting) void reconnectOnLaunch();
}

function updateStandbyNotice() {
  const lease = selectedLease();
  const show = Boolean(lease && (!lease.active || lease.yielding) && !document.hidden);
  standbyNotice.hidden = !show;
  if (!show) { delete standbyNotice.dataset.message; return; }
  const message = language+Boolean(takeoverRequest)+Boolean(lease.channel);
  if (standbyNotice.dataset.message === message) return;
  standbyNotice.dataset.message = message;
  standbyNotice.replaceChildren(element('p',t('READER_STANDBY')));
  if (!lease.channel) return;
  const takeover = element('button',t('readerTakeover'),'secondary');
  takeover.type = 'button';
  takeover.disabled = Boolean(takeoverRequest);
  takeover.addEventListener('click',async () => {
    if (takeoverRequest) return;
    const controller = new AbortController();
    takeoverRequest = controller;
    updateStandbyNotice();
    // A frozen window can retain its lock until the browser closes it.
    const timer = setTimeout(() => controller.abort(),12000);
    const acquired = await lease.takeOver(controller.signal);
    clearTimeout(timer);
    takeoverRequest = undefined;
    if (acquired && lease === selectedLease() && !document.hidden) {
      if (api?.lease === lease) wakeEventPoll?.();
      else if (!manualWaiting) void reconnectOnLaunch();
    } else {
      if (acquired) void lease.yield();
      scheduleReaderClaim();
    }
    updateStandbyNotice();
  });
  standbyNotice.append(takeover);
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
    if (failure === 'DATA_EPOCH_CHANGED' && api) {
      epochUnverified = true;
      await refresh().catch(() => {});
      updateWorkConnection();
    }
    status(failure,true,err.httpStatus);
  } finally {
    foregroundRequests--;
    for (const resolve of foregroundSettlers) resolve();
    foregroundSettlers.clear();
    updateLeaveDialog(failure);
  }
}

function uiIcon(name, css = 'button-icon') {
  const vector = menuIcon(name,css);
  if (vector) return vector;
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
    try { await act(run); } finally {
      out.disabled = out.hasAttribute('data-session-write') && Boolean(sessionRecovery);
      if (out.hasAttribute('data-manual-backup-start')) updateBackupEvidence();
    }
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
      const label = element('span',t(headers[index]),'cell-label');
      label.setAttribute('aria-hidden','true');
      cell.append(label);
      if (value instanceof Node) cell.append(value);
      else cell.append(document.createTextNode(String(value ?? '—')));
    }
  }
  holder.append(grid);
  return holder;
}

async function refresh(client = api, reloadCatalog = false, signal) {
  const current = await client.request(lastLocalSave ? 'status?compact=1&backupId='+encodeURIComponent(lastLocalSave) : 'status?compact=1',undefined,signal);
  if (signal?.aborted || client !== api) return;
  if (current?.role !== state.role || !Object.hasOwn(current,'session')) throw new Error('PROFILE_MISMATCH');
  const records = reloadCatalog ? await client.request('catalog',undefined,signal) : catalog;
  if (!signal?.aborted && client === api) {
    const changed = acceptStatus(client,current);
    if (reloadCatalog) useCatalog(records);
    if (changed) render();
    return current;
  }
}

function acceptStatus(client,current) {
  const epoch = current.registryEpoch;
  if (catalog && Number.isSafeInteger(current.registryRevision) &&
      catalog.registryRevision !== current.registryRevision) historyCache = undefined;
  const changed = isRegistryEpoch(epoch) && epoch !== client.dataEpoch;
  if (changed) {
    routeRead?.abort();
    forgetReportSnapshot(client);
    catalog = catalogLoading = history = report = selectedRow = importPreview = loanAvailability = undefined;
    lastLocalSave = lastRegistryVerified = registryUncertain = sessionRecovery = latestWorkflowScan = capture = undefined;
    historyCache = undefined;
    clearScanFeedback();
    ++viewRequest;
    homeCatalogRequested = false;
    historyScope = '';
    historyOffset = 0;
    equipmentQuery = '';
    filter = {};
    reportPage = 0;
    guidedMode = personEnrolTarget = undefined;
    for (const dialog of document.querySelectorAll('dialog[open]:not([data-reset-writing])')) dialog.close();
  }
  state = current;
  observeBackup(current.sync);
  if (isRegistryEpoch(epoch)) client.dataEpoch = epoch;
  const mode = readerCompatibility(current);
  if (mode === 'compatible' || mode === 'legacy') epochUnverified = false;
  updateWorkConnection();
  return changed;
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
  const keepDraft = !pending.confirmedStart && !before && !state.session && hasSessionDraft();
  reachable = true;
  completeSessionRecovery(client);
  if (!keepDraft) render();
  else { updateWorkConnection(); redrawEquipment?.(); }
  wakeEventPoll?.();
}

async function sessionAction(action, data) {
  if (sessionRecovery) return false;
  const client = api;
  historyCache = undefined;
  let message, confirmedStart;
  try {
    const reply = await client.request('session/'+action,{
      ...data,...(linkedAttendance() ? {workflowVersion:27} : {}),
    });
    if (client === api && reply?.loanChange) applyLoanChange(reply.loanChange);
    if (client === api) {
      if (reply?.transactionId) lastLocalSave = reply.transactionId;
      else if (action === 'start' || reply?.returnRecorded === true) lastLocalSave = undefined;
    }
    if (action === 'cancel') message = reply?.cancelled === true ? 'roundCancelled' : 'sessionResultUnknown';
    else if (action === 'confirm') message = reply?.transactionId || reply?.returnRecorded === true || reply?.countRecorded === true || reply?.issueRecorded === true || reply?.loanChange ? 'saved' : 'sessionResultUnknown';
    else if (!reply?.id) message = 'sessionResultUnknown';
    else confirmedStart = reply.id;
  } catch (error) {
    if (['SESSION_EXISTS','CANNOT_CANCEL','ITEM_REQUIRED','INVALID_RETURN_CONDITION'].includes(error.message)) message = error.message;
    else if (['CONNECTION_FAILED','NO_ACTIVE_SESSION'].includes(error.message)) message = 'sessionResultUnknown';
    else throw error;
  }
  if (client !== api) return false;
  sessionRecovery = {client,message,id:data.id,confirmedStart};
  await reconcileSession(sessionRecovery);
  return action !== 'start' || Boolean(state?.session && !sessionRecovery);
}

async function loadReport(client,filters,signal) {
  const merged = {attendance:[],unmatchedExits:[],activityHours:[]};
  const rounds = new Map();
  const query = new URLSearchParams(Object.entries(filters).filter(([key]) => key === "year" || key === "term"));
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
let historyCache;
let reportPage = 0;
async function updateView(signal) {
  const client = api;
  const requestedPage = page;
  const request = ++viewRequest;
  if (requestedPage === 'history') {
    const query = new URLSearchParams({offset:String(historyOffset),kind:historyType});
    if (historyScope) {
      const [key,value] = historyScope.split(':');
      query.set(key,value);
    }
    const key = query.toString();
    const epoch = client.dataEpoch;
    const revision = state.eventCursor;
    const cached = reachable && epoch && Number.isSafeInteger(revision) && historyCache?.client === client &&
      historyCache.epoch === epoch && historyCache.key === key && historyCache.revision === revision &&
      performance.now()-historyCache.at < 8000;
    const rows = cached ? historyCache.rows : await client.request('history?'+key,undefined,signal);
    if (signal?.aborted || client !== api || requestedPage !== page || request !== viewRequest) return;
    history = rows;
    if (!cached) historyCache = {client,epoch,key,revision,rows,at:performance.now()};
  }
  if (requestedPage === 'reports') {
    const currentFilter = filter;
    const thin = state?.capabilities?.includes('report-data');
    const loaded = thin ? await loadClientReport(client,catalog,{
      year:Number(currentFilter.year),term:Number(currentFilter.term),
    },signal) : {result:await loadReport(client,currentFilter,signal)};
    if (signal?.aborted || client !== api || requestedPage !== page || request !== viewRequest) return;
    if (loaded.catalog && loaded.catalog !== catalog) useCatalog(loaded.catalog);
    report = loaded.result;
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
      if (dialog) {
        if (!dialog.hasAttribute('data-reset-writing')) dialog.close();
      } else if (entry.route === 'exit') showLeaveDialog(leaveApp,true);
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
  void showRoute(entry.route,cancelLocalCapture);
}

function backWithinApp() {
  const dialog = document.querySelector('dialog[open]');
  if (dialog) { if (!dialog.hasAttribute('data-reset-writing')) dialog.close(); return; }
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

async function navigate(next,trigger) {
  if (traversal || next === page) return;
  if (trigger && hasDraft() && !window.confirm(t('registryDiscardDraft'))) return;
  const dockTap = Boolean(trigger?.closest('#nav'));
  const source = dockTap || dock.includes(next) ? undefined : trigger?.querySelector('.campus-icon');
  routeFlight = next !== 'home' && source ? {next,from:takeIcon(source)} : undefined;
  if (dockTap || (dock.includes(next) && next !== 'home')) homeOrigin = undefined;
  else if (page === 'home' && source && trigger?.dataset.destination) homeOrigin = trigger.dataset.destination;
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
  void showRoute(next,true);
}

async function showRoute(next, cancelLocalCapture = false) {
  stopIconFlight();
  const from = next === 'home' && page === homeOrigin && !dock.includes(page) ?
    takeIcon(screen.querySelector('.toolbar-icon')) : !dock.includes(next) && routeFlight?.next === next ? routeFlight.from : undefined;
  routeFlight = undefined;
  routeRead?.abort();
  const pending = new AbortController();
  routeRead = pending;
  const cancellation = cancelLocalCapture && capture && next !== 'registry' ? cancelCapture() : undefined;
  if (page === 'setup' && next !== 'setup') setupProfile = setupProof = setupVerification = undefined;
  if (page === 'registry' && next !== 'registry') guidedMode = selectedRow = personEnrolTarget = undefined;
  if (!toast?.sticky && !toast?.code.startsWith('backupOutcome')) flash.hidden = true;
  page = next;
  if (page === 'history') historyOffset = 0;
  render();
  window.scrollTo(0,0);
  screen.focus({preventScroll:true});
  if (from) {
    const target = next === 'home' ? screen.querySelector('.tile [data-route-icon="'+homeOrigin+'"]') ??
      screen.querySelector('[data-route-icon="'+homeOrigin+'"]') : screen.querySelector('.toolbar-icon');
    flyIcon(from,target);
  }
  try {
    if (cancellation) await cancellation;
    if (pending.signal.aborted) return;
    if (api && next === 'home' && state?.session && !catalog) {
      await loadHomeCatalog(api,pending.signal);
      if (!pending.signal.aborted && catalog) render();
    }
    if (api && catalogPages.has(next)) await showPageData(pending.signal);
  } catch (err) {
    if (!pending.signal.aborted) status(err.message,true);
  } finally {
    if (routeRead === pending) { routeRead = undefined; wakeEventPoll?.(); }
  }
}
async function showPageData(signal) {
  const client = api;
  if (!client || !client.readerAllowed() || (page === 'registry' && readerCompatibility(state) === 'incompatible')) return;
  const revision = state?.registryRevision;
  if (!catalog || (Number.isSafeInteger(revision) && catalog.registryRevision !== revision)) {
    const loading = client.request('catalog',undefined,signal);
    catalogLoading = loading;
    render();
    try {
      const records = await loading;
      if (api === client && !signal?.aborted) useCatalog(records);
    } finally {
      if (catalogLoading === loading) catalogLoading = undefined;
      if (api === client && !signal?.aborted) render();
    }
  }
  if (api === client && !signal?.aborted && ['history','reports'].includes(page)) await updateView(signal);
}
function pollingPaused() {
  return foregroundRequests || routeRead || capture || document.hidden || !navigator.onLine || !api?.lease.active || api.lease.yielding;
}
function preserveEditing() {
  const editing = document.activeElement;
  return hasDraft() || (screen.contains(editing) && editing.matches('input, select, textarea') &&
    ['registry','connection','setup'].includes(page));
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
  if (state?.epochRequired && readerCompatibility(state) === 'compatible' && records.registryEpoch !== api?.dataEpoch) {
    epochUnverified = true;
    updateWorkConnection();
    throw new Error('DATA_EPOCH_CHANGED');
  }
  catalog = records;
  if (Number.isSafeInteger(records?.registryRevision)) state.registryRevision = records.registryRevision;
  if (Number.isSafeInteger(records?.loanRevision) && Array.isArray(records.loanedItemIds)) {
    if (!loanAvailability || records.loanRevision >= loanAvailability.revision) {
      const counts = new Map();
      records.loanedItemIds.forEach((id,index) => counts.set(id,(counts.get(id) ?? 0)+(records.loanQuantities?.[index] ?? 1)));
      loanAvailability = {revision:records.loanRevision,counts};
    }
  }
}

function applyLoanChange(data) {
  if (!loanAvailability || data.previousLoanRevision !== loanAvailability.revision ||
      !Number.isSafeInteger(data.loanRevision) || typeof data.loanItemId !== 'string' ||
      typeof data.loaned !== 'boolean') return;
  if (data.loaned) loanAvailability.counts.set(data.loanItemId,data.loanedQuantity ?? 1);
  else loanAvailability.counts.delete(data.loanItemId);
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
  if (page !== 'home' || !state?.session || catalog || homeCatalogRequested || !client.readerAllowed()) return;
  homeCatalogRequested = true;
  try {
    const records = await client.request('catalog',undefined,signal);
    if (client === api && !signal?.aborted) useCatalog(records);
    else if (client === api) homeCatalogRequested = false;
  } catch {
    if (client === api) homeCatalogRequested = false;
  }
}

async function watch(client, connectionSignal) {
  let cursor = state.eventCursor ?? 0;
  let initialized = Number.isSafeInteger(state.eventCursor), misses = 0, catalogDirty = false, lastSync = 0;
  while (!connectionSignal.aborted && client === api) {
    const working = Boolean(state?.session);
    const suspended = document.hidden || !client.lease.active || client.lease.yielding;
    const interval = suspended ? 8000 : misses ? Math.min(12000,750 * 2 ** Math.min(misses,4)) :
      working ? 300 : page === 'backup' || state?.sync?.sending ? 2000 : 8000;
    await waitForEventPoll(interval + Math.floor(Math.random()*(reachable && state?.session ? 25 : 300)));
    if (connectionSignal.aborted || client !== api) return;
    if (pollingPaused()) continue;
    await runBackground(async signal => {
      const stale = () => signal.aborted || connectionSignal.aborted || client !== api || pollingPaused();
      reconnectProbe = !reachable || misses > 0;
      if (reconnectProbe) updateWorkConnection();
      try {
        const query = new URLSearchParams({after:cursor,snapshot:1,immediate:1,compact:1});
        if (client.dataEpoch) query.set('epoch',client.dataEpoch);
        const compactFeed = initialized && reachable && !misses && state.capabilities?.includes('compact-events') && client.dataEpoch;
        if (compactFeed) query.set('pulse','1');
        if (Date.now()-lastSync >= (working ? 4000 : 1800)) {
          if (lastLocalSave) query.set('backupId',lastLocalSave);
          if (page === 'home' || page === 'backup' || backupAttempt) query.set('backup','1');
          if (query.has('backup') || query.has('backupId')) lastSync = Date.now();
        }
        const feed = await client.request('events?'+query,undefined,signal);
        if (stale()) return;
        if (feed.reset && feed.registryEpoch && feed.registryEpoch !== client.dataEpoch) {
          if (feed.snapshot?.role === state.role) acceptStatus(client,feed.snapshot);
          else await refresh(client,false,signal);
          if (stale()) return;
          reachable = true;
          if (catalogPages.has(page) && !state.resetPending) await showPageData(signal);
          else render();
          cursor = feed.cursor;
          state.eventCursor = cursor;
          initialized = true;
          catalogDirty = false;
          return;
        }
        const recovering = !reachable;
        reconnectProbe = false;
        misses = 0;
        const backupChanged = feed.sync && JSON.stringify(feed.sync) !== JSON.stringify(state.sync);
        if (feed.sync) { state.sync = feed.sync; observeBackup(feed.sync); }
        if (!feed.events.length && !feed.reset) {
          if (state.resetPending && !recovering) {
            await refresh(client,false,signal);
            if (stale()) return;
            render();
          }
          if (recovering) {
            await refresh(client,false,signal);
            if (stale()) return;
            reachable = true;
            completeSessionRecovery(client);
            updateWorkConnection();
            if (page === 'home') await loadHomeCatalog(client,signal);
            if (stale()) return;
            if (!preserveEditing() && catalogPages.has(page)) await showPageData(signal);
            else if (!preserveEditing() || (hasSessionDraft() && state.session)) render();
            else redrawEquipment?.();
          }
          if (catalogDirty && catalog && !preserveEditing()) {
            const records = await client.request('catalog',undefined,signal);
            if (stale()) return;
            useCatalog(records);
            catalogDirty = false;
            render();
          }
          if (backupChanged) updateBackupEvidence();
          cursor = feed.cursor;
          state.eventCursor = cursor;
          initialized = true;
          return;
        }
        const changed = feed.reset || feed.events.some(event => event.type === 'registry.changed');
        if (changed || feed.events.some(event => event.type === 'session.closed')) historyCache = undefined;
        catalogDirty ||= changed;
        const readCatalog = catalogDirty && Boolean(catalog) && !preserveEditing();
        const wasActive = state?.session;
        if (feed.pulse && !feed.reset && !recovering && feed.registryEpoch === client.dataEpoch) {
          if (feed.pulse.role !== state.role || !Object.hasOwn(feed.pulse,'session')) throw new Error('PROFILE_MISMATCH');
          const {session,loanRevision,outstandingLoans} = feed.pulse;
          state = {...state,session,loanRevision,outstandingLoans};
          if (readCatalog) {
            const records = await client.request('catalog',undefined,signal);
            if (stale()) return;
            useCatalog(records);
            catalogDirty = false;
          }
        } else if (feed.snapshot) {
          if (feed.snapshot.role !== state.role) throw new Error('PROFILE_MISMATCH');
          acceptStatus(client,feed.snapshot);
          if (readCatalog) {
            const records = await client.request('catalog',undefined,signal);
            if (stale()) return;
            useCatalog(records);
            catalogDirty = false;
          }
        } else {
          await refresh(client,readCatalog,signal);
          if (readCatalog) catalogDirty = false;
          if (stale()) return;
        }
        reachable = true;
        if (feed.sync) { state.sync = feed.sync; observeBackup(feed.sync); }
        for (const event of feed.events) {
          if (event.data) applyLoanChange(event.data);
          if (initialized && event.type === 'session.closed' && event.data?.transactionId &&
              (event.data.id === wasActive?.id || event.data.id === latestWorkflowScan?.id)) {
            lastLocalSave = event.data.transactionId;
          }
        }
        updateBackupEvidence();
        await loadHomeCatalog(client,signal);
        if (stale()) return;
        updateWorkConnection();
        const reconciled = completeSessionRecovery(client);
        rememberWorkflowScan(feed.events,state.session ?? wasActive ?? latestWorkflowScan);
        if (initialized && feed.events.some(event => event.type === 'scan.accepted')) rfidObserved = true;
        const rejection = feed.events.at(-1);
        if (initialized && wasActive && rejection?.type === 'scan.rejected' && !['attendance','loans','inventory'].includes(page)) {
          status(rejection.data.code,true);
        }
        if (!reconciled && initialized && wasActive && !state.session && feed.events.some(event =>
          event.type === 'session.closed' && (!event.data?.id || event.data.id === wasActive.id))) status('saved');
        if (['reports','history'].includes(page) && !feed.reset &&
            !feed.events.some(event => ['registry.changed','session.closed'].includes(event.type))) {
          cursor = feed.cursor;
          state.eventCursor = cursor;
          initialized = true;
          return;
        }
        if ((!preserveEditing() || (hasSessionDraft() && state.session)) &&
            (['home','connection','backup','history','reports'].includes(page) ||
             (['attendance','loans','inventory'].includes(page) && (wasActive || state.session)))) await updateView(signal);
        else redrawEquipment?.();
        if (!stale()) {
          cursor = feed.cursor;
          state.eventCursor = cursor;
          initialized = true;
        }
      } catch (error) {
        if (stale()) return;
        ++misses;
        const transient = error.message === 'CONNECTION_FAILED' && navigator.onLine && misses === 1;
        if (error.message === 'CONNECTION_FAILED') showBackupUnconfirmed();
        reconnectProbe = transient;
        if (transient) updateWorkConnection();
        else if (reachable) {
          reachable = false;
          if (page === 'home') render();
          else { updateWorkConnection(); redrawEquipment?.(); }
        } else updateWorkConnection();
      } finally {
        if (client === api && reconnectProbe && misses !== 1) { reconnectProbe = false; updateWorkConnection(); }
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
  routeRead?.abort();
  eventLoop?.abort();
  wakeEventPoll?.();
  const previous = api;
  previous?.close();
  if (previous?.lease !== client.lease) previous?.lease.close();
  if (waitingLease && waitingLease !== client.lease) waitingLease.close();
  waitingLease = undefined;
  manualWaiting = false;
  launchMisses = 0;
  backupAttempt = historyCache = undefined;
  clearScanFeedback();
  catalog = catalogLoading = history = report = selectedRow = importPreview = loanAvailability = undefined;
  homeCatalogRequested = false;
  filter = {};
  historyScope = '';
  historyOffset = 0;
  api = client;
  state = current;
  client.dataEpoch = isRegistryEpoch(current.registryEpoch) ? current.registryEpoch : undefined;
  client.mutationBlock = () => {
    const mode = compatibility();
    return client !== api || mode === 'unknown' ? 'READER_UNVERIFIED' :
      mode === 'incompatible' ? 'READER_INCOMPATIBLE' : undefined;
  };
  epochUnverified = false;
  resetRecovery = undefined;
  guidedMode = personEnrolTarget = undefined;
  sessionRecovery = undefined;
  registryUncertain = undefined;
  lastRegistryVerified = undefined;
  lastLocalSave = undefined;
  clearTimeout(launchRetry);
  reachable = true;
  reconnectProbe = false;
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
  if (foregroundRequests !== 1 || capture) throw new Error('PROFILE_ACTIVE');
  if (!profile) throw new Error('INVALID_PROFILE');
  const candidate = new HttpTransport(profile.endpoint,profile.credential);
  const lease = requireReaderLease(candidate);
  profileSwitching = true;
  updateWorkConnection();
  try {
    await claimManualReader(lease);
    const proof = profile === setupProfile && setupVerification && performance.now() - setupVerification.at < 5000;
    const current = proof && !api ? setupVerification.current : await candidate.request('status');
    verifyProfile(profile,current);
    if (api) {
      const live = api.endpoint === candidate.endpoint ? current : await api.request('status');
      if (live.session || capture) throw new Error('PROFILE_ACTIVE');
    }
    if (profile.role === 'operator') localStorage.setItem(savedProfileKey,rememberOperator(profile,current));
    await activateConnection(candidate,current);
  } catch (error) {
    if (api !== candidate) {
      candidate.close();
      if (api?.lease !== lease && waitingLease !== lease) lease.close();
    }
    throw error;
  } finally {
    profileSwitching = false;
    updateWorkConnection();
  }
}

async function reconnectOnLaunch(retry = false) {
  const profile = savedOperator();
  if (!profile?.auto || pendingReconnect || api || manualWaiting) return;
  if (document.hidden || !navigator.onLine || foregroundRequests || (retry && preserveEditing())) {
    clearTimeout(launchRetry);
    launchRetry = setTimeout(() => reconnectOnLaunch(true),8000);
    return;
  }
  const client = new HttpTransport(profile.endpoint,profile.credential);
  const lease = requireReaderLease(client);
  if (waitingLease && waitingLease !== lease) waitingLease.close();
  waitingLease = lease;
  if (!await lease.claim()) { client.close(); scheduleReaderClaim(); return; }
  if (api || pendingReconnect || document.hidden || waitingLease !== lease) {
    client.close();
    if (api?.lease !== lease && !pendingReconnect) void lease.yield();
    return;
  }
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
    if (lease.yielding || document.hidden) return;
    render();
    status(error.message,true);
    if (error.message === 'CONNECTION_FAILED') {
      launchMisses++;
      clearTimeout(launchRetry);
      launchRetry = setTimeout(() => reconnectOnLaunch(true),
        Math.min(20000,2000*2**Math.min(launchMisses,4))+Math.floor(Math.random()*1000));
    } else {
      waitingLease = undefined;
      lease.close();
      updateStandbyNotice();
    }
  }
}

async function checkSetupProfile(profile) {
  const candidate = new HttpTransport(profile.endpoint,profile.credential);
  const lease = requireReaderLease(candidate);
  setupProof = 'checking';
  setupVerification = undefined;
  flash.hidden = true;
  render();
  try {
    await claimManualReader(lease);
    const current = await candidate.request('status');
    verifyProfile(profile,current);
    if (profile === setupProfile) {
      setupVerification = {current,at:performance.now()};
      setupProof = 'verified';
    }
  } catch (error) {
    const code = error.message === 'CONNECTION_FAILED'
      ? navigator.onLine ? 'CONNECTION_FAILED' : 'WIFI_UNAVAILABLE'
      : error.message;
    if (profile === setupProfile) setupProof = {code,httpStatus:error.httpStatus};
  } finally {
    candidate.close();
    if (api?.lease !== lease && waitingLease !== lease) lease.close();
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
    const {code,httpStatus} = setupProof;
    const problem = element('p',errorDetail(code,httpStatus),'muted');
    problem.setAttribute('role','status');
    verification.append(problem);
    if (code === 'CONNECTION_FAILED') {
      verification.append(element('p',t('setupLocalNetwork')));
      if (location.origin !== 'https://kpj3com-hub.github.io') {
        const official = element('a',t('openOfficialApp'),'setup-link');
        official.href = 'https://kpj3com-hub.github.io/CampusRFID-PWA/';
        verification.append(element('p',t('setupOfficialOrigin')),official);
      }
      verification.append(caGuide(profile));
    }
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
async function checkResetResult(pending) {
  if (pending.client !== api) return;
  let current;
  try { current = await refresh(pending.client); }
  catch { status('resetUncertain',true); render(); return; }
  if (!current) return;
  if (current.resetPending) {
    status('RESET_CLEANUP_PENDING',true);
  } else if (current.registryEpoch && current.registryEpoch !== pending.epoch && current.storage.ready !== false) {
    resetRecovery = undefined;
    status('resetDone');
  } else if (current.registryEpoch === pending.epoch && current.storage.ready !== false) {
    resetRecovery = undefined;
    status('resetNotApplied',true);
  } else {
    status('resetUncertain',true);
  }
  render();
}

async function previewReset() {
  const client = api;
  const epoch = client.dataEpoch;
  const preview = await client.request('data/reset/preview',{});
  const dialog = element('dialog',undefined,'leave-dialog reset-dialog');
  const heading = element('h2',t('resetData'));
  heading.id = 'reset-dialog-title';
  dialog.setAttribute('aria-labelledby',heading.id);
  const review = element('form');
  const phrase = input('phrase','resetPhrase');
  phrase.querySelector('input').autocomplete = 'off';
  const discard = element('input');
  discard.type = 'checkbox';
  discard.required = true;
  const acknowledge = element('label',undefined,'reset-acknowledge');
  acknowledge.append(discard,element('span',t('resetDiscard')));
  const actions = element('div',undefined,'actions');
  const cancel = element('button',t('closeDetails'),'secondary');
  const proceed = element('button',t('resetReview'),'reset-danger');
  cancel.type = 'button';
  proceed.type = 'submit';
  actions.append(cancel,proceed);
  review.append(phrase,acknowledge,actions);
  const counts = element('ul',undefined,'reset-counts');
  const keys = ['people','cards','subjects','items','categories','history','loans','queue','acknowledged'];
  if (Object.hasOwn(preview.counts ?? {},'groups')) keys.splice(1,0,'groups');
  for (const key of keys) {
    counts.append(element('li',t('resetCount_'+key)+' · '+(preview.counts?.[key] ?? '—')));
  }
  const note = element('p',t('resetWarning'));
  note.setAttribute('role','status');
  let confirmation;
  review.addEventListener('submit',event => {
    event.preventDefault();
    if (dialog.hasAttribute('data-reset-writing')) return;
    if (!confirmation) {
      const value = new FormData(review).get('phrase')?.trim();
      if (!['RESET','รีเซต'].includes(value) || !discard.checked) {
        note.textContent = t('INVALID_RESET_CONFIRMATION');
        return;
      }
      confirmation = {challenge:preview.challenge,phrase:value,discard:true,confirm:true};
      phrase.hidden = acknowledge.hidden = true;
      note.textContent = t('resetFinalWarning');
      proceed.textContent = t('resetNow');
      cancel.focus();
      return;
    }
    if (client !== api || epoch !== client.dataEpoch) { dialog.close(); status('RESET_STALE',true); return; }
    dialog.dataset.resetWriting = '';
    proceed.disabled = cancel.disabled = true;
    note.textContent = t('resetWorking');
    void act(async () => {
      const pending = {client,epoch};
      try { await client.request('data/reset/commit',confirmation); }
      catch (err) {
        if (!['CONNECTION_FAILED','RESET_CLEANUP_PENDING','STORAGE_MEMORY','STORAGE_WRITE_FAILED'].includes(err.message)) {
          throw err;
        }
      }
      resetRecovery = pending;
      await checkResetResult(pending);
      wakeEventPoll?.();
    }).finally(() => dialog.close());
  });
  cancel.addEventListener('click',() => dialog.close());
  dialog.addEventListener('cancel',event => {
    if (dialog.hasAttribute('data-reset-writing')) event.preventDefault();
  });
  dialog.addEventListener('close',() => dialog.remove(),{once:true});
  dialog.append(heading,note,element('p',t('resetPreserves')),counts,review);
  document.body.append(dialog);
  dialog.showModal();
}

function resetSettings() {
  const details = element('details',undefined,'setup-help reset-settings');
  details.append(element('summary',t('resetData')));
  if (state.resetPending) details.append(element('p',t('RESET_CLEANUP_PENDING')));
  if (resetRecovery) details.append(button('resetCheck',() => checkResetResult(resetRecovery),'secondary'));
  else if (state.resetPending) details.append(button('resetCheck',async () => { await refresh(); render(); },'secondary'));
  else if (!state.resetPending) {
    details.append(element('p',t('resetBackupHint')),button('resetReview',previewReset,'secondary'));
  }
  return details;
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
      element('p',t('databaseUsage')+' · '+state.storage.bytes+' / '+state.storage.limit+' B','muted'),
      ...(Number.isFinite(state.storage.filesystemCapacity) && Number.isFinite(state.storage.filesystemBytes)
        ? [element('p',t('filesystemFree')+' · '+Math.max(0,state.storage.filesystemCapacity-state.storage.filesystemBytes)+' B','muted')] : []),
    ),
    setupLink(),connectionActions(),
    ...(state.role === 'admin' && state.capabilities?.includes('reset-all-data') ? [resetSettings()] : []));
  const suggested = ['127.0.0.1','localhost','[::1]'].includes(location.hostname) ? location.origin : '';
  return panel(setup(),installationControls(),profileControls(),savedProfileControls(),setupLink(),
    connectionAdvanced(element('p',t('hint'),'muted'),form([
      input('endpoint','endpoint',suggested,'url'), input('credential','credential','','password'),
    ],'connect',async data => {
      const candidate = new HttpTransport(data.get('endpoint'),data.get('credential'));
      const lease = requireReaderLease(candidate);
      try {
        await claimManualReader(lease);
        const current = await candidate.request('status');
        if (!['admin','operator'].includes(current.role)) throw new Error('PROFILE_MISMATCH');
        await activateConnection(candidate,current);
      } catch (error) {
        candidate.close();
        if (api?.lease !== lease && waitingLease !== lease) lease.close();
        throw error;
      }
    })));
}
function connectionActions() {
  const actions = element('div',undefined,'actions session-actions');
  actions.append(decoratedButton('backup','backup',trigger => navigate('backup',trigger),'secondary','button-icon'),button('disconnect', async () => {
      const saved = savedOperator();
      if (saved?.auto) {
        const {endpoint,credential} = saved;
        localStorage.setItem(savedProfileKey,JSON.stringify({endpoint,credential,auto:false}));
      }
      await cancelCapture();
      if (waitingLease && waitingLease !== api.lease) waitingLease.close();
      waitingLease = undefined;
      manualWaiting = false;
      routeRead?.abort();
      eventLoop?.abort(); wakeEventPoll?.(); api.close(); api.lease.close(); catalogLoading = undefined;
      api = state = catalog = history = report = selectedRow = loanAvailability = undefined;
      homeCatalogRequested = false;
      sessionRecovery = registryUncertain = lastLocalSave = lastRegistryVerified = undefined;
      resetRecovery = backupAttempt = historyCache = undefined;
      clearScanFeedback();
      clearTimeout(launchRetry);
      latestWorkflowScan = undefined; reachable = reconnectProbe = false;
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

let popupScan, scanPopup, scanPopupTimer;
function clearScanFeedback() {
  clearTimeout(scanPopupTimer);
  scanPopup?.remove();
  scanPopup = popupScan = undefined;
}
function scanFeedback(scan) {
  if (!scan || scan === popupScan) return;
  clearScanFeedback();
  popupScan = scan;
  const tone = scan.error ? 'problem' : scan.pending ? 'waiting' : 'ready';
  const result = element('div',undefined,'scan-feedback scan-popup '+tone);
  scanPopup = result;
  result.setAttribute('role','status');
  result.append(element('strong',t(scan.error ? 'scanFailed' : scan.pending ?
    'scanPending' : scan.saved ? 'scanSaved' : 'scanOk')));
  if (scan.error) {
    const dismiss = element('button',t('closeDetails'),'secondary');
    dismiss.type = 'button';
    dismiss.addEventListener('click',() => result.remove());
    result.append(element('span',errorText(scan.error),'scan-name'),dismiss);
  } else {
    const names = [scan.personId && displayName('people',scan.personId),
      scan.itemId && displayName('items',scan.itemId)].filter(Boolean);
    if (names.length) result.append(element('span',names.join(' / '),'scan-name'));
    scanPopupTimer = setTimeout(() => result.remove(),1050);
  }
  screen.before(result);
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
  dialog.append(heading,element('p',t('equipmentLoaned')));
  for (const entry of loan.borrowers ?? [loan]) {
    dialog.append(panel(element('p',t('borrowerName')+' · '+(entry.personId ? displayName('people',entry.personId) : t('healthUnknown'))),
      element('p',t('approver')+' · '+(entry.teacherId ? displayName('people',entry.teacherId) : t('approverUnknown'))),
      element('p',t('quantity')+' · '+(entry.quantity ?? 1)),
      element('p',t('borrowedAt')+' · '+(knownDate(entry.at) ? prettyDate(entry.at) : t('healthUnknown')))));
  }
  if (loan.moreBorrowers) dialog.append(element('p',t('seeEquipmentHistory')));
  dialog.append(close);
  document.body.append(dialog);
  dialog.showModal();
}

const equipmentTones = {equipmentAvailable:'ready',equipmentLoaned:'problem',equipmentDamaged:'waiting',
  equipmentUnknown:'unknown', inventoryFound:'ready',inventoryMissing:'problem'};
const equipmentPageSize = 48;
const linkedAttendance = () => state?.capabilities?.includes('linked-attendance');
const stockIssueEnabled = () => state?.capabilities?.includes('stock-issue');
const quantityEnabled = () => state?.capabilities?.includes('equipment-quantity');
const academicEnabled = () => state?.capabilities?.includes('academic-definitions');
function quantityInput(key,minimum,maximum,value = '') {
  const inputLabel = input(key,key,value,'number');
  const field = inputLabel.querySelector('input');
  Object.assign(field,{min:String(minimum),max:String(maximum),step:'1'});
  return inputLabel;
}

function equipmentTile(item,key,canOpen,loaned) {
  const card = canOpen ? button('equipmentLoaned',() => showLoanDetails(item),'equipment-tile') :
    element('div',undefined,'equipment-tile');
  const mark = element('span',undefined,'health-dot '+equipmentTones[key]);
  mark.setAttribute('aria-hidden','true');
  const label = element('span',undefined,'equipment-tile-status');
  label.append(mark,element('span',t(key)+(loaned && key === 'equipmentDamaged' ? ' · '+t('equipmentLoaned') : '')));
  card.replaceChildren(uiIcon('equipment'),element('strong',rowName(item) ?? item.id),label);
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
    const snapshot = live && loanAvailability && loanAvailability.revision === state?.loanRevision ? loanAvailability.counts : undefined;
    const inventory = kind === 'inventory';
    const expected = inventory ? session?.expected ?? [] : undefined;
    const missing = new Set(session?.missing);
    const items = inventory ? expected.map(id => catalogRow('items',id) ?? {id}) :
      (catalog?.items ?? []).filter(row => row.categoryId === category() && row.active !== false && !row.deleted);
    const totals = new Map((inventory ? ['inventoryFound','inventoryMissing','equipmentUnknown'] :
      ['equipmentAvailable','equipmentLoaned','equipmentDamaged','equipmentUnknown']).map(key => [key,0]));
    let total = 0, issued = 0;
    const search = equipmentQuery.trim().toLocaleLowerCase();
    const visible = [];
    for (const item of items) {
      const original = item.quantity ?? 1;
      const consumed = item.issuedQuantity ?? 0;
      const quantity = Math.max(0,original-consumed);
      const bad = Math.min(quantity,item.damagedQuantity ?? (item.condition === 'damaged' ? quantity : 0));
      const loaned = Math.min(quantity-bad,snapshot?.get(item.id) ?? 0);
      const available = snapshot && item.condition === 'ok' ? quantity-bad-loaned : 0;
      const unknown = quantity-available-loaned-bad;
      const key = inventory ? (!live || !Array.isArray(session?.missing) ? 'equipmentUnknown' :
        missing.has(item.id) ? 'inventoryMissing' : 'inventoryFound') :
        !live ? 'equipmentUnknown' : loaned ? 'equipmentLoaned' : bad ? 'equipmentDamaged' :
          available ? 'equipmentAvailable' : 'equipmentUnknown';
      if (inventory) totals.set(key,totals.get(key)+1);
      else {
        total += original;
        issued += consumed;
        for (const [name,amount] of [['equipmentAvailable',available],['equipmentLoaned',loaned],
          ['equipmentDamaged',bad],['equipmentUnknown',unknown]]) totals.set(name,totals.get(name)+amount);
      }
      if (inventory || !search || [item.id,item.name,item.nameEn].some(value => value?.toLocaleLowerCase().includes(search))) {
        visible.push({item,key,loaned,original,consumed,quantity,bad,available,unknown});
      }
    }
    const summary = element('div',undefined,'actions equipment-summary');
    if (inventory) {
      const found = live && Array.isArray(session?.missing) ? session.found ?? totals.get('inventoryFound') : undefined;
      const expectedCount = session?.expectedCount ?? items.length;
      const percent = found === undefined ? undefined : expectedCount ? Math.round(100*found/expectedCount) : 0;
      summary.append(element('strong',t('found')+' · '+(found ?? '—')+' / '+expectedCount+' · '+(percent === undefined ? '—' : percent+'%')));
      const progress = element('progress');
      progress.max = expectedCount || 1;
      if (found !== undefined) progress.value = Math.min(found,expectedCount);
      progress.setAttribute('aria-label',t('inventoryProgress'));
      summary.append(progress);
    } else {
      summary.append(element('strong',t('equipmentTotal')+' · '+total));
      for (const [key,count] of totals) summary.append(element('span',t(key)+' · '+count));
      if (issued) summary.append(element('span',t('issuedQuantity')+' · '+issued));
      if (live && !snapshot && Number.isSafeInteger(state?.loanRevision)) summary.append(button('refreshEquipment',async () => {
        const client = api;
        const records = await client.request('catalog');
        if (client === api) { useCatalog(records); draw(); }
      },'secondary'));
    }
    const grid = element('div',undefined,'equipment-grid');
    const offset = Math.min(equipmentPage[kind],Math.max(0,Math.floor((visible.length-1)/equipmentPageSize)*equipmentPageSize));
    equipmentPage[kind] = offset;
    for (const {item,key,loaned,original,consumed,quantity,bad,available,unknown} of visible.slice(offset,offset+equipmentPageSize)) {
      const tile = equipmentTile(item,key,Boolean(loaned),loaned);
      if (inventory && quantity > 1) tile.append(element('span',t('quantity')+' · '+quantity,'equipment-tile-quantity'));
      if (!inventory && (original > 1 || consumed)) {
        const detail = element('span',undefined,'equipment-tile-quantity');
        const counts = [['equipmentTotal',original],['equipmentAvailable',available],['equipmentLoaned',loaned],
          ['equipmentDamaged',bad],['equipmentUnknown',unknown]];
        if (consumed) counts.push(['issuedQuantity',consumed]);
        for (const [label,value] of counts) detail.append(element('span',t(label)+' '+value));
        tile.append(detail);
      }
      grid.append(tile);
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

function checkoutSelector() {
  const choices = select('linkedInId','openCheckIns',[['',t('chooseValue')]]);
  const field = choices.querySelector('select');
  const bounded = state.capabilities.includes('checkout-cursor');
  let next = bounded ? '' : 0;
  let walk;
  const clear = () => { walk = undefined; };
  field.addEventListener('change',clear);
  const more = button('loadOpenCheckIns',async () => {
    const client = api;
    let response;
    try { response = await client.request('attendance/open?'+(bounded ?
      new URLSearchParams({cursor:next}) : 'offset='+next)); }
    catch (error) {
      if (error.message === 'CHECKOUT_SEARCH_CHANGED') {
        next = '';
        field.options.length = 1;
        clear();
      }
      throw error;
    }
    if (client !== api || !field.isConnected) return;
    const loaded = new Set([...field.options].map(option => option.value));
    for (const row of response.rows.filter(row => !loaded.has(row.id))) field.append(new Option(
      [displayName('subjects',row.subjectId),row.occurrence,prettyDate(row.closedAt),
        bounded ? t('checkOutUnverified') : t('remainingCheckOut')+' '+row.remaining].join(' · '),row.id));
    next = bounded ? response.nextCursor : response.nextOffset;
    more.hidden = next === null;
    if (next === null && field.options.length === 1) field.options[0].textContent = t('noOpenCheckIns');
    else if (bounded && !response.rows.length && next !== null) status('continueCheckOut');
  },'secondary');
  return {choices,more,exhausted:() => next === null,continuing:() => Boolean(walk),
    async prepare(value) {
      if (!bounded) return true;
      const id = value.linkedInId;
      let result;
      try {
        result = await api.request('attendance/checkout?'+new URLSearchParams({in:id,cursor:walk ?? ''}));
      } catch (error) {
        if (error.message === 'CHECKOUT_SEARCH_CHANGED') clear();
        throw error;
      }
      walk = result.nextCursor;
      if (walk) { status('continueCheckOut'); return false; }
      if (!result.remaining || !result.ticket) {
        field.selectedOptions[0]?.remove();
        field.value = '';
        status('CHECKIN_REQUIRED',true);
        return false;
      }
      value.checkoutTicket = result.ticket;
      return true;
    }};

}
function workflows(kind) {
  const session = state.session;
  if (session && session.kind !== kind) {
    return panel(element('p',t('activeRound')+' · '+t(session.kind)),
      button('resumeRound',() => navigate(session.kind)));
  }
  const scan = latestWorkflowScan?.kind === kind && (!session || latestWorkflowScan.id === session.id)
    ? latestWorkflowScan : undefined;
  scanFeedback(scan);
  if (!session) {
    const categories = options('categories');
    const categoryField = kind === 'attendance' ? undefined : select('categoryId','category',categories,
      categories.some(([id]) => id === lastCategory) ? lastCategory : categories[0]?.[0]);
    const fields = kind === 'attendance'
      ? [select('subjectId','subject',options('subjects')),select('action','action',choices(['in','out'])),
          input('occurrence','occurrence','','text',linkedAttendance()),input('startsAt','starts','','datetime-local')]
      : [categoryField];
    const checkout = kind === 'attendance' && linkedAttendance() ? checkoutSelector() : undefined;
    const legacyFields = [...fields];
    if (checkout) fields.push(checkout.choices,checkout.more);
    if (kind === 'loans') fields.push(select('mode','borrower',choices(['teacher','student'])),
      select('action','action',choices(stockIssueEnabled() ? ['borrow','issue','return'] : ['borrow','return'])));
    const actionLabels = linkedAttendance() || stockIssueEnabled();
    const prepare = form(fields,'prepare',async data => {
      const value = {...Object.fromEntries(data),kind};
      if (value.startsAt) value.startsAt = new Date(value.startsAt).toISOString();
      if (checkout && value.action === 'out') {
        try { if (!await checkout.prepare(value)) return false; }
        finally { updateAction(); }
      }
      if (value.categoryId) chooseCategory(value.categoryId);
      if (kind !== 'attendance' && quantityEnabled()) {
        value.quantityMode = true;
        if (kind === 'inventory') {
          if (stockIssueEnabled()) value.perItemQuantity = true;
          else value.countInventory = true;
        }
      }
      if (value.action === 'return' && state.capabilities?.includes('return-condition')) value.requireReturnCondition = true;
      return sessionAction('start',value);
    });
    prepare.dataset.sessionStart = '';
    const startButton = prepare.querySelector('button[type="submit"]');
    startButton.dataset.sessionWrite = '';
    const action = prepare.querySelector('[name="action"]');
    const updateAction = () => {
      const selected = action?.value;
      if (actionLabels) startButton.textContent = t(selected === 'out' && checkout?.continuing() ? 'continueCheckOutButton' :
        kind === 'inventory' ? 'startInventory' :
        {in:'startAttendanceIn',out:'startAttendanceOut',borrow:'startBorrow',issue:'startIssue',return:'startReturn'}[selected]);
      if (!checkout) return;
      const linked = selected === 'out';
      for (const label of legacyFields) {
        const control = label.querySelector('input,select');
        if (control === action) continue;
        label.hidden = control.disabled = linked;
      }
      const field = checkout.choices.querySelector('select');
      checkout.choices.hidden = field.disabled = !linked;
      checkout.more.hidden = !linked || checkout.exhausted();
    };
    action?.addEventListener('change',updateAction);
    checkout?.choices.addEventListener('change',updateAction);
    updateAction();
    const category = categoryField?.querySelector('select');
    if (category) category.addEventListener('change',() => {
      chooseCategory(category.value);
      equipmentPage[kind] = 0;
      redrawEquipment?.();
    });
    return panel(backupEvidence(true),prepare,...(kind === 'loans' ? [equipmentBoard('loans',() => category.value)] : []));
  }
  const awaiting = session.stage === 'await_teacher';
  const prompt = awaiting ? 'scanTeacher' : kind === 'attendance' ? 'scanStudents' :
    session.mode === 'student' ? 'scanLoans' : 'scanItems';
  const count = session.recordCount ?? (Array.isArray(session.records) ? session.records.length : undefined);
  const parts = [element('p',t('activeRound')+' · '+t(kind)),element('h2',t(prompt)),
    element('p',t('count')+' · '+(count ?? '—')),backupEvidence(true)];
  if (session.teacherId) parts.push(element('p',t('teacher')+' · '+displayName('people',session.teacherId)));
  if (session.borrowerId) parts.push(element('p',t('borrowerName')+' · '+displayName('people',session.borrowerId)));
  if (kind === 'attendance') parts.push(attendanceCounts(session.action === 'in' ? count : undefined,
    session.action === 'out' ? count : undefined));
  if (kind === 'attendance' && session.rosterKnown === false) parts.push(element('p',t('unassignedRoster'),'muted'));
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
  if (quantityEnabled() && session.pendingItemId && Number.isInteger(session.pendingQuantity) &&
      (kind === 'inventory' || loanAuthority)) {
    const fields = [quantityInput('quantity',kind === 'inventory' ? 0 : 1,session.pendingQuantity)];
    if (kind === 'loans' && session.action === 'return') {
      fields.push(select('condition','returnCondition',[['',t('selectReturnCondition')],['ok',t('returnNormal')],['damaged',t('returnDamaged')]]));
    }
    const confirm = form(fields,'confirmQuantity',data => sessionAction('confirm',{
      id:session.id,itemId:session.pendingItemId,quantity:Number(data.get('quantity')),
      confirmation:session.pendingConfirmation,...(data.has('condition') ? {condition:data.get('condition')} : {}),
    }));
    confirm.querySelector('button[type="submit"]').dataset.sessionWrite = '';
    parts.push(confirm);
  } else if (session.action === 'issue' && session.pendingItemId && loanAuthority) {
    const confirm = button('confirmIssue',() => sessionAction('confirm',{
      id:session.id,itemId:session.pendingItemId,confirmation:session.pendingConfirmation,
    }));
    confirm.dataset.sessionWrite = '';
    actions.append(confirm);
  } else if (session.requireReturnCondition && session.pendingItemId && loanAuthority) {
    const condition = select('condition','returnCondition',[['',t('selectReturnCondition')],
      ['ok',t('returnNormal')],['damaged',t('returnDamaged')]]);
    const confirm = form([condition],'confirmReturn',data =>
      sessionAction('confirm',{id:session.id,itemId:session.pendingItemId,condition:data.get('condition')}));
    confirm.querySelector('button[type="submit"]').dataset.sessionWrite = '';
    parts.push(confirm);
  } else if (!awaiting && (kind === 'inventory' || (kind === 'loans' && loanAuthority &&
      session.mode === 'teacher' && session.pendingItemId))) {
    const manual = state.capabilities?.includes('manual-backup');
    const label = kind === 'loans' ? (manual ? 'saveLoanLocal' : 'saveLoan') : (manual ? 'confirmLocal' : 'confirm');
    const save = button(label,() => sessionAction('confirm',{id:session.id}));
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
        if (changed) {
          if (current.field) uidFillResult(current,next);
          else render();
        }
      } catch (error) {
        if (signal.aborted || capture !== current || foregroundRequests) return;
        if (error.message === 'CAPTURE_NOT_FOUND') {
          capture = undefined;
          if (current.field) current.message.textContent = t('captureExpired');
          else { render(); status('captureExpired'); }
          return;
        }
        failed = true;
      }
    });
    if (failed) await delay(2000);
  }
}
async function confirmCapture(current) {
  if (registryUncertain) { updateRegistryRecovery(); return; }
  let result;
  try { result = await current.client.request('rfid/capture/confirm',{key:current.key}); }
  catch (error) {
    if (error.message !== 'CONNECTION_FAILED') throw error;
    try { result = await current.client.request('rfid/capture/status',{key:current.key}); }
    catch { throw new Error('CAPTURE_UNCERTAIN'); }
  }
  if (result.phase !== 'saved') throw new Error('CAPTURE_UNCERTAIN');
  if (capture === current) capture = undefined;
  personEnrolTarget = undefined;
  await refresh(current.client,true);
  if (api === current.client) { render(); status('saved'); }
}
async function beginRegistryCapture(target,record) {
  const client = api;
  const key = Array.from(crypto.getRandomValues(new Uint8Array(16)),byte => byte.toString(16).padStart(2,'0')).join('');
  const state = await client.request('rfid/capture/start',{key,entity:target,record});
  const current = {client,key,state,label:target === 'cards' ? displayName('people',record.personId) : record.name};
  if (api !== client || page !== 'registry') {
    await cancelCapture(current);
    return;
  }
  capture = current;
  render();
  void waitForCapture(current);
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
    return panel(title,form(fields,target === 'cards' ? 'enrolScanCard' : 'enrolScanTag',data =>
      beginRegistryCapture(target,Object.fromEntries(data))));
  }
  const current = capture;
  return panel(title,element('p',current.label),
    ...(current.state.phase === 'captured' ? [
      element('strong',t('uid')+' · '+current.state.uid),element('p',t('enrolPreview')),
      button('enrolConfirm',() => confirmCapture(current)),
    ] : [element('p',t(current.state.reason || 'enrolPresent'))]),
    button('cancel',async () => { await cancelCapture(current); render(); },'secondary'));
}
function scanUidField(name,caption,value,type,itemId) {
  const field = input(name,caption,value,'text',name === 'uid');
  if (state.role !== 'admin' || !state.capabilities?.includes('uid-fill')) return field;
  const pair = element('div',undefined,'uid-field');
  pair.append(field,button('fillUid',() => startUidFill(field.querySelector('input'),type,itemId),'secondary'));
  return pair;
}

async function startUidFill(field,entity,itemId) {
  const client = api;
  const key = Array.from(crypto.getRandomValues(new Uint8Array(16)),byte => byte.toString(16).padStart(2,'0')).join('');
  const phase = await client.request('rfid/capture/start',{key,entity,itemId});
  if (client !== api || !field.isConnected) {
    await cancelCapture({client,key});
    return;
  }
  const dialog = element('dialog',undefined,'leave-dialog');
  const message = element('p',t('enrolPresent'));
  message.setAttribute('role','status');
  const done = element('button',t('cancel'),'secondary');
  done.type = 'button';
  done.addEventListener('click',() => dialog.close());
  const current = {client,key,state:phase,field,dialog,message,done};
  dialog.append(element('h2',t('fillUid')),message,done);
  dialog.addEventListener('close',() => {
    dialog.remove();
    if (capture === current) void cancelCapture(current);
  },{once:true});
  document.body.append(dialog);
  capture = current;
  dialog.showModal();
  void waitForCapture(current);
}

function uidFillResult(current,phase) {
  if (phase.phase === 'captured') {
    if (current.field.isConnected && api === current.client) {
      current.field.value = phase.uid;
      current.field.dispatchEvent(new Event('input',{bubbles:true}));
      current.message.textContent = t('uidFilled');
    }
    current.done.textContent = t('closeDetails');
  } else if (phase.phase === 'rejected') current.message.textContent = errorText(phase.reason);
}

function nextEquipmentId(category) {
  if (!category) return '';
  const items = catalog?.items ?? [];
  const ids = items.filter(item => item.categoryId === category).map(item => item.id);
  const parts = ids.map(id => /^(.*?)([0-9]{1,10})$/.exec(id));
  const first = parts[0];
  const consistent = first && parts.every(part => part && part[1] === first[1] && part[2].length === first[2].length);
  const used = new Set(items.map(item => item.id));
  const next = (prefix,digits,serial) => {
    const ceiling = 10 ** digits;
    while (++serial < ceiling) {
      const candidate = prefix+String(serial).padStart(digits,'0');
      if (!used.has(candidate)) return candidate;
    }
    return '';
  };
  const preserve = consistent ? next(first[1],first[2].length,
    parts.reduce((maximum,part) => Math.max(maximum,Number(part[2])),0)) : '';
  return preserve || next(category.toUpperCase().slice(0,43)+'-',4,0);
}

function registryEvidence(pending) {
  const {route,data} = pending;
  const uid = value => String(value ?? '').replace(/[\s:-]/g,'').toUpperCase();
  if (route === 'registry/cards/replace') {
    const old = catalogRow('cards',uid(data.oldUid)), replacement = catalogRow('cards',uid(data.newUid));
    return Boolean(old?.revoked && replacement?.personId && replacement.personId === old.personId);
  }
  if (route.startsWith('registry/import/')) {
    const target = {students:'people',teachers:'people',assets:'items',offerings:'subjects'}[data.entity] ?? data.entity;
    return data.rows.every(row => {
      const entry = catalogRow(target,row.id);
      return entry && entry.name === row.name && (!row.uid || (target === 'items' ? entry.uid === uid(row.uid) :
        catalogRow('cards',uid(row.uid))?.personId === row.id));
    });
  }
  const target = route.split('/').at(-1);
  const row = catalogRow(target,target === 'cards' ? uid(data.id) : data.id);
  if (!row) return false;
  if (data.operation === 'delete') return row.deleted === true;
  if (data.operation === 'suspend') return row.active === false;
  if (data.operation === 'revoke') return row.revoked === true;
  const guard = ['createOnly','editOnly','expectedRegistryRevision','operation','id'];
  const projected = pending.projected ?? data;
  return !row.deleted && row.active !== false && Object.entries(projected).every(([key,value]) => {
    if (guard.includes(key) || (key === 'uid' && !value)) return true;
    if (key === 'roster' && Array.isArray(value)) {
      return Array.isArray(row.roster) && row.roster.length === value.length && value.every(id => row.roster.includes(id));
    }
    if (value === null) return row[key] === null;
    return JSON.stringify(row[key] ?? (value === '' ? '' : undefined)) === JSON.stringify(key === 'uid' ? uid(value) : value);
  });
}

function updateRegistryRecovery() {
  const notice = document.querySelector('#registry-write-check');
  if (!notice) return;
  notice.hidden = !registryUncertain;
  notice.replaceChildren();
  if (registryUncertain) notice.append(element('p',t('registryCheckNeeded')),button('checkSessionStatus',checkRegistryWrite,'secondary'));
}
async function checkRegistryWrite() {
  const pending = registryUncertain;
  if (!pending || pending.client !== api) return;
  try {
    const records = await pending.client.request('catalog');
    if (pending.client !== api || registryUncertain !== pending) return;
    if (records.registryEpoch !== pending.epoch) {
      epochUnverified = true;
      updateWorkConnection();
      updateRegistryRecovery();
      return;
    }
    useCatalog(records);
    const matches = registryEvidence(pending);
    if (matches || pending.receipt) lastRegistryVerified = {route:pending.route,data:pending.data};
    registryUncertain = undefined;
    updateRegistryRecovery();
    status(pending.receipt ? 'saved' : matches ? 'registryMatches' : 'registryChecked',!pending.receipt);
  } catch {
    updateRegistryRecovery();
  }
}
async function registryWrite(route,data,projected) {
  if (registryUncertain) { updateRegistryRecovery(); return false; }
  if (lastRegistryVerified?.route === route && JSON.stringify(lastRegistryVerified.data) === JSON.stringify(data)) {
    status('registryMatches'); return false;
  }
  const client = api;
  const epoch = client.dataEpoch;
  let reply;
  try { reply = await client.request(route,data); }
  catch (error) {
    if (!['CONNECTION_FAILED','STORAGE_WRITE_FAILED','STORAGE_MEMORY','STORAGE_UNAVAILABLE'].includes(error.message)) throw error;
    registryUncertain = {client,route,data,projected,epoch};
    status(error.message,true,error.httpStatus);
    await checkRegistryWrite();
    return false;
  }
  if (!reply?.transactionId) {
    registryUncertain = {client,route,data,projected,epoch};
    await checkRegistryWrite();
    return false;
  }
  if (reply?.transactionId) lastLocalSave = reply.transactionId;
  try {
    const records = await client.request('catalog');
    if (client !== api) return false;
    if (records.registryEpoch !== epoch) throw new Error('DATA_EPOCH_CHANGED');
    useCatalog(records);
    return true;
  } catch {
    registryUncertain = {client,route,data,projected,epoch,receipt:reply.transactionId};
    updateRegistryRecovery();
    return false;
  }
}

function registryLegacy() {
  const enabled = state.role === 'admin' ? ['people','cards','subjects','items','categories'] : ['subjects'];
  if (!enabled.includes(entity)) entity = 'subjects';
  const tabs = element('div',undefined,'actions');
  for (const type of enabled) tabs.append(button(type,async () => {
    if (entity !== type) await cancelCapture();
    entity = type; selectedRow = undefined; importPreview = undefined; render();
  },entity === type ? '' : 'secondary'));
  const row = selectedRow;
  const fields = [entity === 'cards' ? scanUidField('id','uid',row?.id ?? '',row ? 'fill-card' : 'fill-unassigned') :
    input('id','id',row?.id ?? '')];
  if (entity === 'items' && row) fields[0].querySelector('input').readOnly = true;
  if (entity !== 'cards') fields.push(input('name','name',row?.name ?? '', 'text', true));
  if (entity === 'people') fields.push(select('role','role',choices(['student','teacher']),row?.role));
  if (entity === 'cards') fields.push(select('personId','personId',options('people'),row?.personId));
  if (entity === 'categories') fields.push(input('nameEn','nameEn',row?.nameEn ?? '', 'text', true));
  if (entity === 'items') fields.push(scanUidField('uid','uid',row?.uid ?? '','fill-unassigned',row?.id),
    select('categoryId','category',options('categories'),row?.categoryId ?? lastCategory),
    select('condition','condition',choices(['ok','damaged']),row?.condition));
  if (entity === 'subjects') fields.push(select('kind','kind',choices(['course','activity']),row?.kind),
    input('year','year',row?.year ?? '', 'number', true),
    select('term','term',['1','2','3'].map(value => [value,value]),String(row?.term ?? '1')),
    select('roster','roster',options('people',person => person.role === 'student'),row?.roster ?? [],true));
  if (state.role === 'admin' && (entity !== 'items' || row)) fields.push(select('operation','operation',
    choices(entity === 'cards' && state.capabilities?.includes('card-lifecycle') ?
      ['save','suspend','delete','revoke'] : ['save','suspend','delete']),'save'));
  const edit = form(fields,entity === 'items' && !row ? 'saveAndNextItem' : 'apply',async data => {
    const input = {...Object.fromEntries(data),operation:data.get('operation') ?? 'save'};
    if (!input.nameEn) delete input.nameEn;
    if (entity === 'subjects') {
      Object.assign(input,{year:Number(input.year),term:Number(input.term),roster:data.getAll('roster')});
    }
    if (entity === 'items' && !row && input.operation === 'save') input.createOnly = true;
    if (!await registryWrite('registry/'+entity,input)) return false;
    if (entity === 'items' && input.categoryId) chooseCategory(input.categoryId);
    selectedRow = undefined;
    render(); status('saved');
  });
  const rows = element('div');
  const category = edit.querySelector('[name="categoryId"]');
  const tools = element('div',undefined,'actions');
  const search = element('input');
  search.type = 'search';
  search.setAttribute('aria-label',t('equipmentSearch'));
  const suggestion = element('button',undefined,'secondary');
  suggestion.type = 'button';
  const nextItem = () => nextEquipmentId(category?.value);
  suggestion.addEventListener('click',() => {
    const field = edit.querySelector('[name="id"]');
    field.value = nextItem();
    field.dispatchEvent(new Event('input',{bubbles:true}));
  });
  function drawRows() {
    const filter = search.value.trim().toLocaleLowerCase();
    rows.replaceChildren(table(entity === 'items' ? ['id','name','condition','edit'] :
      ['id','name','operation','edit'],(catalog?.[entity] ?? []).filter(record => !record.deleted &&
      (!category || record.categoryId === category.value) && (!filter ||
      [record.id,record.name,record.nameEn].some(value => value?.toLocaleLowerCase().includes(filter)))).map(record => [
        record.id,rowName(record) || displayName('people',record.personId),
        entity === 'items' ? t(record.condition ?? 'healthUnknown') :
          record.revoked ? t('revoked') : record.active === false ? t('suspend') : '—',
        button('edit',() => { selectedRow = record; render(); screen.querySelector('[name=id]')?.focus(); },'secondary'),
      ])));
    if (category) {
      const id = !row && nextItem();
      suggestion.textContent = id ? t('useSuggested')+' · '+id : '';
      suggestion.hidden = !id;
    }
  }
  if (category) {
    search.addEventListener('input',drawRows);
    category.addEventListener('change',() => { chooseCategory(category.value); drawRows(); });
    tools.append(labelled('equipmentSearch',search),suggestion);
    if (row) tools.append(button('addNextItem',() => { selectedRow = undefined; render(); },'secondary'));
  }
  drawRows();
  const extra = [];
  if (state.role === 'admin' && state.capabilities?.includes('bulk-import') && ['people','items'].includes(entity)) {
    extra.push(importView(entity === 'people' ? 'students' : 'assets'));
  }
  if (state.role === 'admin' && entity === 'cards' && state.capabilities?.includes('card-lifecycle')) {
    extra.push(cardReplacement(row));
  }
  const canCapture = state.role === 'admin' && state.capabilities?.includes('rfid-capture') && ['cards','items'].includes(entity);
  const pending = element('div');
  pending.id = 'registry-write-check';
  pending.hidden = true;
  return panel(tabs,element('h2',t(entity)),pending,edit,tools,rows,...(canCapture ? [enrolment(entity,row)] : []),...extra);
}
function cardReplacement(row) {
    const oldCards = select('registeredCard','chooseRegisteredCard',[['',t('chooseRegisteredCard')],
      ...(catalog?.cards ?? []).filter(card => card.active !== false && !card.revoked && !card.deleted)
        .map(card => [card.id,displayName('people',card.personId)+' · '+card.id])],row?.id ?? '');
    oldCards.querySelector('select').required = false;
    const replace = form([oldCards,scanUidField('oldUid','oldUid',row?.id ?? '','fill-card'),
      scanUidField('newUid','newUid','','fill-unassigned')],'replaceCard',async data => {
      const {oldUid,newUid} = Object.fromEntries(data);
      if (!await registryWrite('registry/cards/replace',{oldUid,newUid})) return false;
      selectedRow = undefined; render(); status('saved');
    });
    oldCards.querySelector('select').addEventListener('change',event => {
      replace.querySelector('[name="oldUid"]').value = event.currentTarget.value;
    });
    return panel(element('h2',t('replaceCard')),replace);
}
const guidedSections = {
  teachers:['people','teacher'], students:['people','student'], groups:['groups'],
  courses:['subjects','course'], activities:['subjects','activity'],
  departments:['departments'], courseDefinitions:['courseDefinitions'],
  items:['items'], categories:['categories'], cards:['cards'], registryImport:[],
};
const groupFiltersKeys = ['educationLevel','classYear','department','section'];
const liveGroups = () => (catalog?.groups ?? []).filter(group => group.active !== false && !group.deleted);

function groupFilters(onChange) {
  const filters = element('div',undefined,'grid academic-filters');
  const fields = groupFiltersKeys.map(key => {
    const values = [...new Set(liveGroups().map(group => String(group[key] ?? '')).filter(Boolean))].sort();
    const control = select(key,key,[['',t('allHistory')],...values.map(value => [value,value])]);
    const field = control.querySelector('select');
    field.required = false;
    field.addEventListener('change',onChange);
    filters.append(control);
    return [key,field];
  });
  return {filters,matches:group => fields.every(([key,field]) => !field.value ||
    (group && String(group[key] ?? '') === field.value))};
}

function namedGroupValue(key,value = '',optional = false) {
  const customValue = '\x01';
  const presets = key === 'department' ? [...kicecReference.departments,
    ...options('departments').map(([,name]) => name)] : key === 'educationLevel' ?
    kicecReference.levels.map(([level]) => level) : [];
  const values = [...new Set([...presets,...liveGroups().map(group => group[key]),value].filter(Boolean))].sort();
  const selector = select(key,key,[['',t('chooseValue')],...values.map(item => [item,item]),
    [customValue,t('enterNewValue')]],value);
  const chosen = selector.querySelector('select');
  const custom = input(key+'Custom','newAcademicValue','','text',true);
  const field = custom.querySelector('input');
  const sync = () => {
    custom.hidden = chosen.value !== customValue;
    field.required = !custom.hidden;
    field.disabled = custom.hidden;
  };
  chosen.required = !optional;
  chosen.addEventListener('change',sync);
  sync();
  return {selector,custom,read:() => (chosen.value === customValue ? field.value : chosen.value).trim(),
    fill(item) {
      if ([...chosen.options].some(option => option.value === item)) chosen.value = item;
      else { chosen.value = customValue; field.value = item; }
      sync();
      chosen.dispatchEvent(new Event('change',{bubbles:true}));
    }};
}

function referencePanel(content, sources) {
  const details = element('details',undefined,'setup-help');
  details.append(element('summary',t('kicecReference')),element('p',kicecReference.campus+' · '+t('referenceAdmissionsYear')+' '+kicecReference.admissionsYear,'muted'),
    element('p',t('kicecReferenceHint'),'muted'),...content);
  const links = element('div',undefined,'actions');
  for (const [key,url] of sources) {
    const link = element('a',t(key));
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    links.append(link);
  }
  details.append(links);
  return details;
}

function groupEditor(row) {
  const controls = Object.fromEntries(['educationLevel','department','major','section'].map(key =>
    [key,namedGroupValue(key,row?.[key],key === 'major' || key === 'section')]));
  const year = input('classYear','classYear',row?.classYear ?? '','number');
  const yearInput = year.querySelector('input');
  yearInput.min = '1';
  yearInput.max = '99';
  const levelReference = select('referenceLevel','referenceLevel',[['',t('chooseValue')],...kicecReference.levels
    .map(([level,number],index) => [String(index),level+' '+number])]);
  const departmentReference = select('referenceDepartment','referenceDepartment',[['',t('chooseValue')],
    ...kicecReference.departments.map(name => [name,name])]);
  for (const widget of [levelReference,departmentReference]) widget.querySelector('select').required = false;
  levelReference.addEventListener('change',event => {
    const value = event.target.value;
    if (!value) return;
    const [level,number] = kicecReference.levels[Number(value)];
    controls.educationLevel.fill(level);
    yearInput.value = number;
  });
  departmentReference.addEventListener('change',event => {
    if (event.target.value) controls.department.fill(event.target.value);
  });
  return {fields:[controls.educationLevel.selector,controls.educationLevel.custom,year,
    ...['department','major','section'].flatMap(key => [controls[key].selector,controls[key].custom]),
    referencePanel([levelReference,departmentReference],[['kicecAdmissions',kicecReference.sources.admissions],
      ['kicecDepartments',kicecReference.sources.departments]])],
    values:() => ({classYear:Number(yearInput.value),
      ...Object.fromEntries(Object.entries(controls).map(([key,value]) => [key,value.read()]))})};
}

function studentGroupFields(groupId) {
  let rows = liveGroups();
  const selected = rows.find(row => row.id === groupId);
  const levels = [...new Set([...kicecReference.levels.map(([key]) => key),...rows.map(row => row.educationLevel)])];
  const keys = ['educationLevel','classYear','department'];
  const fields = keys.map(key => select(key,key,[]));
  const controls = fields.map(field => field.querySelector('select'));
  const groupField = select('groupId','studentGroup',[]);
  const group = groupField.querySelector('select');
  group.required = false;
  const set = (control,choices,value,blank) => {
    control.replaceChildren(new Option(t(blank),''),
      ...choices.map(([key,label]) => new Option(label,key)));
    control.value = choices.some(([key]) => String(key) === String(value)) ? value : '';
  };
  const values = row => keys.map(key => String(row?.[key] ?? ''));
  const current = () => controls.map(control => control.value);
  const refreshFields = (values,id) => {
    let matches = rows;
    const year = [];
    for (const [level,number] of kicecReference.levels) if (!values[0] || values[0] === level) year.push(String(number));
    const departments = [...kicecReference.departments,...options('departments').map(([,name]) => name)];
    const presets = [levels,year,departments];
    for (const [index,control] of controls.entries()) {
      control.required = false;
      const choices = [...new Set([...presets[index],...matches.map(row => String(row[keys[index]]))])];
      set(control,choices.map(value => [value,value]),values[index],'allHistory');
      if (control.value) matches = matches.filter(row => String(row[keys[index]]) === control.value);
    }
    set(group,matches.map(row => [row.id,row.name]),id,'unclassifiedStudent');
  };
  controls.forEach((control,index) => control.addEventListener('change',() => {
    const values = current().map((value,i) => i > index ? '' : value);
    refreshFields(values,'');
  }));
  refreshFields(values(selected),groupId);
  return {fields:[...fields,groupField],selectGroup(id) {
    rows = liveGroups();
    refreshFields(values(rows.find(row => row.id === id)),id);
  }};
}

function rosterEditor(row) {
  const known = row ? [['keep',t('keepRoster')]] : [];
  const type = select('rosterMode','roster',[...known,['unassigned',t('unassignedRoster')],['assigned',t('assignRoster')]],
    row ? 'keep' : 'unassigned');
  const mode = type.querySelector('select');
  const people = (catalog?.people ?? []).filter(person => person.role === 'student' &&
    ((!person.deleted && person.active !== false) || row?.roster?.includes(person.id)));
  const allowed = new Set(people.map(person => person.id));
  const initial = Array.isArray(row?.roster) ? row.roster.filter(id => allowed.has(id)) : [];
  const manual = new Set(initial), groups = new Set(), exclude = new Set();
  const chosen = () => [...new Set([...manual,...people.filter(person => !person.deleted && person.active !== false &&
    groups.has(person.groupId)).map(person => person.id)])].filter(id => !exclude.has(id));
  const summary = element('p');
  summary.setAttribute('role','status');
  const groupList = element('div',undefined,'academic-choices');
  const studentList = element('div',undefined,'academic-choices');
  const search = element('input');
  search.type = 'search';
  const filter = groupFilters(drawGroups);
  const choice = (text,checked,change) => {
    const label = element('label',undefined,'academic-choice');
    const check = element('input');
    check.type = 'checkbox';
    check.checked = checked;
    check.addEventListener('change',() => change(check.checked));
    label.append(check,element('span',text));
    return label;
  };
  const drawCount = () => {
    const count = mode.value === 'keep' ? row.roster?.length : mode.value === 'assigned' ? chosen().length : undefined;
    summary.textContent = count === undefined ? t('unassignedRoster') : t('selectedStudents')+' · '+count;
  };
  function drawGroups() {
    groupList.replaceChildren(...liveGroups().filter(filter.matches).map(group =>
      choice(group.name,groups.has(group.id),checked => {
        if (checked) groups.add(group.id); else groups.delete(group.id);
        drawCount();
        drawStudents();
      })));
    if (!groupList.childElementCount) groupList.append(empty());
  }
  function drawStudents() {
    const query = search.value.trim().toLocaleLowerCase();
    const selection = new Set(chosen());
    studentList.replaceChildren(...people.filter(person => !query ||
      [person.id,person.name].some(value => value?.toLocaleLowerCase().includes(query)))
      .map(person => choice(person.name+' · '+person.id,selection.has(person.id),checked => {
        if (checked) { manual.add(person.id); exclude.delete(person.id); }
        else { manual.delete(person.id); exclude.add(person.id); }
        drawCount();
      })));
  }
  search.addEventListener('input',drawStudents);
  const adjustments = element('details',undefined,'setup-help');
  adjustments.append(element('summary',t('adjustStudents')),labelled('registrySearch',search),studentList);
  const clear = button('clearRoster',() => {
    manual.clear(); groups.clear(); exclude.clear();
    drawGroups(); drawStudents(); drawCount();
    mode.dispatchEvent(new Event('change',{bubbles:true}));
  },'secondary');
  const box = element('div',undefined,'academic-roster');
  box.append(element('p',t('groupSnapshotHelp'),'muted'),
    ...(Array.isArray(row?.roster) && initial.length !== row.roster.length ?
      [element('p',t('rosterObsolete'),'muted')] : []),
    filter.filters,groupList,adjustments,clear);
  const sync = () => { box.hidden = mode.value !== 'assigned'; drawCount(); };
  mode.addEventListener('change',sync);
  drawGroups(); drawStudents(); sync();
  const wrapper = element('div',undefined,'academic-roster');
  wrapper.append(type,summary,box);
  return {wrapper,selection() {
    if (mode.value === 'keep') return {input:{},expected:{}};
    if (mode.value === 'unassigned') return {input:{roster:null},expected:{roster:null}};
    return {input:{roster:[...manual],rosterGroups:[...groups],rosterExclude:[...exclude]},expected:{roster:chosen()}};
  }};
}

function courseReference(name,code) {
  const control = select('referenceCourse','referenceCourse',[['',t('chooseValue')],
    ...kicecReference.courses.map(([id,title,year],index) => [String(index),id+' · '+title+' ('+year+')'])]);
  control.querySelector('select').required = false;
  control.addEventListener('change',event => {
    if (!event.target.value) return;
    const [courseCode,title] = kicecReference.courses[Number(event.target.value)];
    name.value = title;
    code.value = courseCode;
  });
  return referencePanel([control],[['kicecHandbook2567',kicecReference.sources.handbook2567],
    ['kicecHandbook2568',kicecReference.sources.handbook2568]]);
}

function courseChoices(name,code,row) {
  const definitions = new Map(kicecReference.courses.map(([id,title,year]) => [id,{title,year}]));
  for (const [id,title] of options('courseDefinitions')) definitions.set(id,{title});
  if (row?.courseCode && !definitions.has(row.courseCode)) definitions.set(row.courseCode,{title:row.name});
  const opts = [['',t('chooseValue')],[String.fromCharCode(1),t('enterNewValue')]];
  const codeChoice = select('courseCodeChoice','courseCode',[...opts,...[...definitions].map(([id,{year}]) =>
    [id,id+(year ? ' ('+year+')' : '')])]);
  const nameChoice = select('courseNameChoice','name',[...opts,...[...definitions].map(([id,{title,year}]) =>
    [id,title+' · '+id+(year ? ' ('+year+')' : '')])]);
  const controls = [codeChoice,nameChoice].map(widget => widget.querySelector('select'));
  const [nameField,codeField] = [name,code].map(widget => widget.querySelector('input'));
  const fill = value => {
    for (const control of controls) control.value = value;
    const pair = definitions.get(value);
    name.hidden = code.hidden = Boolean(pair) || !value;
    nameField.required = Boolean(value);
    if (pair) { nameField.value = pair.title; codeField.value = value; }
  };
  for (const control of controls) control.addEventListener('change',() => {
    const value = control.value;
    if (!definitions.has(value)) { nameField.value = ''; codeField.value = ''; }
    fill(value);
  });
  fill(row ? (row.courseCode || String.fromCharCode(1)) : '');
  return [codeChoice,nameChoice,referencePanel([],[['kicecHandbook2567',kicecReference.sources.handbook2567],
    ['kicecHandbook2568',kicecReference.sources.handbook2568]])];
}

function guidedGuard(row,revision) {
  return {...(row ? {editOnly:true} : {createOnly:true}),expectedRegistryRevision:revision};
}

function guidedEditor(tableName,kind,row) {
  let revision = catalog?.registryRevision;
  const id = tableName === 'cards' ?
    (row ? input('id','uid',row.id) : scanUidField('id','uid','','fill-unassigned')) :
    input('id','id',row?.id ?? (tableName === 'groups' ? 'group-'+crypto.randomUUID() : ''));
  const automatic = tableName === 'items' && quantityEnabled() && !row;
  id.hidden = tableName === 'groups' || tableName === 'departments' || automatic;
  if (tableName === 'departments' && !row) id.querySelector('input').value = 'department-'+crypto.randomUUID();
  if (automatic) id.querySelector('input').required = false;
  id.querySelector('input').readOnly = Boolean(row);
  if (tableName !== 'cards') id.querySelector('input').pattern = '[A-Za-z0-9_\\-]{1,48}';
  const name = input('name','name',row?.name ?? '');
  const fields = [id];
  if (tableName !== 'cards' && tableName !== 'groups') fields.push(name);
  let group, roster, studentGroup;
  if (tableName === 'groups') {
    group = groupEditor(row);
    fields.push(...group.fields);
  }
  if (tableName === 'people' && kind === 'student') {
    studentGroup = studentGroupFields(row?.groupId);
    fields.push(...studentGroup.fields);
  }
  if (tableName === 'cards') {
    const person = select('personId','personId',options('people').map(([id,name]) => [id,name+' · '+id]),row?.personId);
    if (row) person.querySelector('select').disabled = true;
    fields.push(person);
  }
  if (tableName === 'categories') fields.push(input('nameEn','nameEn',row?.nameEn ?? '','text',true));
  if (tableName === 'items') fields.push(scanUidField('uid','uid',row?.uid ?? '','fill-unassigned',row?.id),
    select('categoryId','category',options('categories'),row?.categoryId ?? lastCategory),
    ...(quantityEnabled() ? [
      ...(stockIssueEnabled() ? [select('tagMode','tagMode',choices(['singleTag','pooledTag']).map(([,label],index) =>
        [index ? 'pool' : 'single',label]),row?.tagMode ?? ((row?.quantity ?? 1) > 1 ? 'pool' : 'single'))] : []),
      quantityInput('quantity',1,999,row?.quantity ?? 1),
      quantityInput('damagedQuantity',0,999,row?.damagedQuantity ?? (row?.condition === 'damaged' ? row.quantity ?? 1 : 0)),
    ] : [select('condition','condition',choices(['ok','damaged']),row?.condition ?? 'ok')]));
  if (tableName === 'subjects') {
    const code = input('courseCode','courseCode',row?.courseCode ?? '','text',true);
    roster = rosterEditor(row);
    fields.push(code,input('year','year',row?.year ?? '','number'),
      select('term','term',['1','2','3'].map(value => [value,value]),String(row?.term ?? '1')),
      roster.wrapper);
    if (kind === 'course') fields.push(...(academicEnabled() ? courseChoices(name,code,row) :
      [courseReference(name.querySelector('input'),code.querySelector('input'))]));
  }
  const editor = form(fields,'registrySave',async data => {
    let input = Object.fromEntries(data);
    for (const key of Object.keys(input)) if (typeof input[key] === 'string') input[key] = input[key].trim();
    if (tableName === 'groups') input = {id:input.id,...group.values()};
    if (tableName === 'people') {
      const {id,name,groupId} = input;
      input = {id,name,role:kind,...(groupId === undefined ? {} : {groupId})};
    }
    if (tableName === 'items' && quantityEnabled()) {
      if (automatic) input.id = nextEquipmentId(input.categoryId);
      if (!input.id) throw new Error('noIdSuggestion');
      input.quantity = Number(input.quantity);
      input.damagedQuantity = Number(input.damagedQuantity);
      input.condition = input.quantity === input.damagedQuantity ? 'damaged' : 'ok';
    }
    if (tableName === 'cards' && row) input.personId = row.personId;
    let expected;
    if (tableName === 'subjects') {
      const selection = roster.selection();
      input = {id:input.id,name:input.name,courseCode:input.courseCode,year:Number(input.year),term:Number(input.term),
        kind,...selection.input};
      expected = {id:input.id,name:input.name,courseCode:input.courseCode,year:input.year,term:input.term,kind,...selection.expected};
    }
    if (tableName === 'categories' && !input.nameEn) input.nameEn = input.name;
    if (tableName === 'groups') expected = {...input,...Object.fromEntries(['educationLevel','department','major','section']
      .map(key => [key,input[key].replace(/[ \t\r\n]+/g,' ')]))};
    if (!await registryWrite('registry/'+tableName,{...input,operation:'save',...guidedGuard(row,revision)},expected)) return false;
    if (tableName === 'items') chooseCategory(input.categoryId);
    if (tableName === 'people' && !row) personEnrolTarget = input.id;
    selectedRow = guidedMode = undefined;
    render();
    status(tableName === 'people' && !row ? 'personSaved' : 'saved');
  });
  if (tableName === 'items' && !row && !automatic) {
    const category = editor.querySelector('[name="categoryId"]');
    editor.append(button('useSuggested',() => {
      const suggestion = nextEquipmentId(category.value);
      if (!suggestion) { status('noIdSuggestion'); return; }
      id.querySelector('input').value = suggestion;
      editedForms.add(editor);
    },'secondary'));
  }
  if (automatic) {
    const category = editor.querySelector('[name="categoryId"]');
    const code = element('output');
    const refreshCode = () => { code.textContent = t('id')+' · '+(nextEquipmentId(category.value) || '—'); };
    category.addEventListener('change',refreshCode);
    refreshCode();
    editor.prepend(code);
  }
  editor.append(button('cancelEdit',async () => {
    await cancelCapture();
    selectedRow = guidedMode = undefined;
    render();
  },'secondary'));
  const body = panel(element('h3',t(row ? 'editExistingRecord' : 'addNewRecord')),editor);
  body.classList.add('registry-guided');
  if (studentGroup && state.role === 'admin') {
    const details = element('details',undefined,'setup-help');
    const extra = groupEditor(undefined);
    details.append(element('summary',t('addStudentGroup')),form(extra.fields,'registrySave',async () => {
      const id = 'group-'+crypto.randomUUID();
      const values = extra.values();
      if (!await registryWrite('registry/groups',{id,...values,operation:'save',...guidedGuard(undefined,catalog.registryRevision)})) return false;
      revision = catalog.registryRevision;
      studentGroup.selectGroup(id);
      details.open = false;
      status('saved');
    }));
    body.append(details);
  }
  if (row && state.role === 'admin') {
    const actions = element('div',undefined,'actions registry-remove');
    for (const action of tableName === 'cards' ? ['suspend','revoke','delete'] : ['suspend','delete']) {
      actions.append(button(action,async () => {
        if (!window.confirm(t('registryRemoveConfirm')+' '+t(action)+'?')) return;
        if (!await registryWrite('registry/'+tableName,{id:row.id,operation:action,...guidedGuard(row,revision)})) return;
        selectedRow = guidedMode = undefined;
        render();
        status('saved');
      },'secondary'));
    }
    body.append(actions);
  }
  return body;
}

function registry() {
  const reader = readerCompatibility(state);
  if (reader === 'incompatible' || reader === 'unknown') {
    return panel(element('p',t('READER_INCOMPATIBLE')),button('settings',() => navigate('connection'),'secondary'));
  }
  if (reader === 'legacy') return registryLegacy();
  const sections = state.role === 'admin' ? Object.keys(guidedSections).filter(key => academicEnabled() || !['departments','courseDefinitions'].includes(key)) : ['courses','activities'];
  const basic = ['departments','courseDefinitions'];
  const grouped = stockIssueEnabled() && state.role === 'admin';
  if (!sections.includes(guidedSection) && !(grouped && guidedSection === 'basicData')) guidedSection = 'courses';
  if (grouped && guidedSection === 'basicData') {
    return panel(element('h2',t('basicData')), ...basic.map(key => button(key,() => {
      guidedSection = key; render();
    })),button('registry',() => { guidedSection = 'teachers'; render(); },'secondary'));
  }
  const [tableName,kind] = guidedSections[guidedSection];
  const tabs = element('div',undefined,'actions registry-tabs');
  if (grouped) {
    const basicButton = button('basicData',async () => {
      if (hasDraft() && !window.confirm(t('registryDiscardDraft'))) return;
      await cancelCapture();
      guidedSection = 'basicData';
      selectedRow = guidedMode = personEnrolTarget = importPreview = undefined;
      render();
    },'app-bubble');
    basicButton.prepend(uiIcon('settings'));
    tabs.append(basicButton);
  }
  for (const section of grouped ? sections.filter(key => !basic.includes(key)) : sections) {
    const action = button(section,async () => {
      if (section === guidedSection || (hasDraft() && !window.confirm(t('registryDiscardDraft')))) return;
      await cancelCapture();
      guidedSection = section;
      selectedRow = guidedMode = personEnrolTarget = importPreview = undefined;
      render();
      if (guidedSections[section][0] === 'cards') {
        const selected = screen.querySelector('.registry-tabs [aria-pressed="true"] .icon-rfid');
        selected?.classList.add('icon-pressed');
        selected?.addEventListener('animationend',() => selected.classList.remove('icon-pressed'),{once:true});
      }
    },'app-bubble');
    const icon = {teachers:'teacher',students:'registry',groups:'registry',courses:'registry',activities:'attendance',
      items:'equipment',categories:'inventory',cards:'rfid',registryImport:'xlsx'}[section];
    action.prepend(uiIcon(icon));
    action.setAttribute('aria-pressed',String(section === guidedSection));
    tabs.append(action);
  }
  const pending = element('div');
  pending.id = 'registry-write-check';
  pending.hidden = true;
  if (!tableName) return panel(tabs,element('h2',t(guidedSection)),pending,
    ...(stockIssueEnabled() ? ['students','teachers','departments','courseDefinitions','offerings','assets'] :
      ['students','assets']).map(importView));

  const canCapture = state.role === 'admin' && state.capabilities?.includes('rfid-capture');
  const parts = [tabs,element('h2',t(guidedSection)),pending];
  if (capture && !capture.field) {
    parts.push(enrolment(tableName === 'items' ? 'items' : 'cards',selectedRow));
    return panel(...parts);
  }
  if (personEnrolTarget && canCapture) {
    parts.push(panel(element('p',t('linkCardPrompt')),
      button('linkCardNow',() => beginRegistryCapture('cards',{personId:personEnrolTarget})),
      button('linkCardLater',() => { personEnrolTarget = undefined; render(); },'secondary')));
  }
  const toolbar = element('div',undefined,'actions');
  toolbar.append(button('addNewRecord',async () => {
    if (hasDraft() && !window.confirm(t('registryDiscardDraft'))) return;
    await cancelCapture();
    selectedRow = personEnrolTarget = undefined;
    guidedMode = 'create';
    render();
    screen.querySelector('[name="id"]')?.focus();
  }));
  toolbar.append(button('refreshRegistry',async () => {
    if (hasDraft() && !window.confirm(t('registryDiscardDraft'))) return;
    await refresh(api,true);
    guidedMode = selectedRow = undefined;
    render();
  },'secondary'));
  parts.push(toolbar);
  if (guidedMode) parts.push(guidedEditor(tableName,kind,selectedRow));
  const search = element('input');
  search.type = 'search';
  const rows = element('div');
  const classify = tableName === 'groups' || guidedSection === 'students';
  const filter = classify ? groupFilters(drawRows) : undefined;
  const assignment = guidedSection === 'students' ? select('filterAssignment','studentGroup',[
    ['',t('allHistory')],['yes',t('classifiedStudent')],['no',t('unclassifiedStudent')]]) : undefined;
  const category = tableName === 'items' ? select('filterCategory','category',[['',t('allHistory')],...options('categories')],lastCategory) : undefined;
  category?.querySelector('select').addEventListener('change',event => chooseCategory(event.target.value));
  for (const control of [assignment,category].filter(Boolean)) {
    control.querySelector('select').required = false;
    control.addEventListener('change',drawRows);
  }
  function drawRows() {
    const query = search.value.trim().toLocaleLowerCase();
    const classified = assignment?.querySelector('select').value;
    const categoryId = category?.querySelector('select').value;
    const groupOf = record => tableName === 'groups' ? record : catalogRow('groups',record.groupId);
    const visible = (catalog?.[tableName] ?? []).filter(record => {
      const group = classify ? groupOf(record) : undefined;
      return !record.deleted && (!kind || (record.role ?? record.kind) === kind) && (!filter || filter.matches(group)) &&
        (!classified || Boolean(group) === (classified === 'yes')) && (!categoryId || categoryId === record.categoryId) &&
        (!query || [record.id,record.name,record.nameEn,record.courseCode,group?.name,
          record.personId && displayName('people',record.personId)].some(value => value?.toLocaleLowerCase().includes(query)));
    });
    const label = record => {
      if (guidedSection === 'students') return groupOf(record)?.name ?? t('unclassifiedStudent');
      if (tableName === 'subjects') return Array.isArray(record.roster) ? t('selectedStudents')+' · '+record.roster.length : t('unassignedRoster');
      if (tableName === 'items') return t(record.condition ?? 'healthUnknown')+' · '+((record.quantity ?? 1)-(record.issuedQuantity ?? 0));
      return record.revoked ? t('revoked') : record.active === false ? t('suspend') : '—';
    };
    rows.replaceChildren(table([...(tableName === 'groups' ? [] : ['id']),'name',guidedSection === 'students' ? 'studentGroup' :
      tableName === 'subjects' ? 'roster' : tableName === 'items' ? 'condition' : 'operation','registryEdit'],visible.map(record => [
      ...(tableName === 'groups' ? [] : [record.id]),rowName(record) || displayName('people',record.personId),label(record),
      button('registryEdit',async () => {
        if (hasDraft() && !window.confirm(t('registryDiscardDraft'))) return;
        await cancelCapture();
        selectedRow = record;
        personEnrolTarget = undefined;
        guidedMode = 'edit';
        render();
        screen.querySelector('[name="name"],[name="id"]')?.focus();
      },'secondary'),
    ])));
    if (tableName === 'categories' && stockIssueEnabled()) for (const record of visible.filter(row => row.active !== false)) {
      rows.append(button('browseCategory',async () => {
        if (hasDraft() && !window.confirm(t('registryDiscardDraft'))) return;
        await cancelCapture();
        chooseCategory(record.id);
        guidedSection = 'items';
        guidedMode = selectedRow = undefined;
        render();
      },'secondary'));
      rows.lastElementChild.append(document.createTextNode(' · '+rowName(record)));
    }
  }
  search.addEventListener('input',drawRows);
  parts.push(labelled('registrySearch',search),...[assignment,category,filter?.filters].filter(Boolean),rows);
  drawRows();
  if (canCapture && (tableName === 'items' || tableName === 'cards')) parts.push(enrolment(tableName,selectedRow));
  if (canCapture && tableName === 'people' && selectedRow?.active !== false && selectedRow) {
    parts.push(button('linkCardNow',() => beginRegistryCapture('cards',{personId:selectedRow.id}),'secondary'));
  }
  if (tableName === 'cards' && state.capabilities?.includes('card-lifecycle')) parts.push(cardReplacement(selectedRow));
  return panel(...parts);
}
function importView(kind) {
  const file = element('input');
  file.name = 'workbook';
  file.type = 'file';
  file.accept = '.xlsx';
  file.required = true;
  const parts = [
    element('h2',t({students:'studentImport',assets:'assetImport',teachers:'teacherImport',departments:'departmentImport',
      courseDefinitions:'definitionImport',offerings:'offeringImport'}[kind])),
    button('downloadTemplate',() => download(template(kind,language),kind+'-template.xlsx',xlsxType),'secondary'),
    form([labelled('spreadsheetFile',file)],'previewImport',async data => {
      const file = data.get('workbook');
      if (!file || file.size > 2 * 1024 * 1024) throw new Error('INVALID_WORKBOOK');
      const bytes = new Uint8Array(await file.arrayBuffer());
      const warnings = [];
      const all = importWorkbook(bytes,kind).map((row,index) => {
        if (kind === 'offerings') return {...row,year:Number(row.year),term:Number(row.term)};
        if (kind !== 'students') return row;
        const {id,name,uid,educationLevel,classYear,department,section} = row;
        const values = [educationLevel,classYear,department,section];
        if (!values.every(Boolean)) {
          warnings.push({index,code:values.some(Boolean) ? 'importPartialGroup' : 'importBlankGroup',values});
          return {id,name,uid};
        }
        const keys = ['educationLevel','classYear','department','section'];
        const groups = liveGroups().filter(group => values.every((value,index) =>
          String(group[keys[index]] ?? '') === value));
        if (groups.length !== 1) warnings.push({index,code:'importExactGroupMissing',values});
        return {id,name,uid,groupId:groups.length === 1 ? groups[0].id : '!'};
      });
      const seen = new Set();
      for (const row of all) {
        if (seen.has(row.id)) throw new Error('ID_ALREADY_ASSIGNED');
        seen.add(row.id);
      }
      const rows = all.slice(0,40);
      const preview = await api.request('registry/import/preview',{entity:kind,rows});
      importPreview = {entity:kind,all,offset:0,rows,preview,warnings};
      render();
    }),
  ];
  if (importPreview?.entity === kind) {
    const {preview,rows,all,offset,warnings} = importPreview;
    parts.push(element('p',t('importProgress')+' · '+offset+' / '+all.length));
    if (!preview) {
      parts.push(button('previewImport',async () => {
        importPreview = {...importPreview,preview:await api.request('registry/import/preview',{entity:kind,rows})};
        render();
      }));
      return panel(...parts);
    }
    parts.push(element('p',t('rowsValidated')+' · '+preview.rows.length+' / '+rows.length));
    const notices = warnings.filter(row => row.index >= offset && row.index < offset+rows.length);
    if (notices.length) parts.push(table(['importRow','educationLevel','classYear','department','section','problem'],
      notices.map(row => [row.index+2,...row.values,t(row.code)])));
    if (preview.issues.length) parts.push(table(['importRow','problem'],preview.issues.map(row => [row.row+offset,t(row.code)])));
    if (preview.rows.length) parts.push(table(['id','name','uid',...(kind === 'students' ? ['studentGroup'] : [])],
      preview.rows.map(({row,card}) => [row.id,row.name,row.uid ?? card?.id ?? '—',
        ...(kind === 'students' ? [catalogRow('groups',row.groupId)?.name ?? '—'] : [])])));

    if (preview.valid) parts.push(button('commitImport',async () => {
      if (!await registryWrite('registry/import/commit',{entity:kind,rows,revision:preview.revision})) return;
      const next = offset+rows.length;
      if (next >= all.length) {
        importPreview = undefined; render(); status('saved');
      } else {
        importPreview = {entity:kind,all,offset:next,rows:all.slice(next,next+40),warnings};
        render(); status('importPartial');
      }
    }));
  }
  return panel(...parts);
}
async function historyDetail(row) {
  const dialog = element('dialog',undefined,'leave-dialog history-detail');
  const close = element('button',t('closeDetails'),'secondary');
  close.type = 'button';
  close.addEventListener('click',() => dialog.close());
  dialog.addEventListener('close',() => dialog.remove(),{once:true});
  const title = element('h2',t(row.kind)+' · '+prettyDate(row.closedAt));
  title.id = 'history-detail-title';
  dialog.setAttribute('aria-labelledby',title.id);
  const content = element('div');
  dialog.append(title,content,close);
  const client = api;
  async function load(offset) {
    const query = new URLSearchParams({kind:row.kind,roundId:row.id,offset:String(offset)});
    if (historyScope) {
      const [key,value] = historyScope.split(':');
      query.set(key,value);
    }
    const reply = await client.request('history?'+query);
    if (client !== api) return;
    const detail = reply.history.find(entry => entry.id === row.id) ?? row;
    const returning = row.kind === 'loans' && row.action === 'return';
    const headings = ['name','items',...(row.kind === 'attendance' ? [] : ['quantity']),'checkIn',...(returning ? ['returnCondition'] : [])];
    const records = (detail.records ?? []).map(scan => [
      scan.personId ? displayName('people',scan.personId) : '—',
      scan.itemId ? displayName('items',scan.itemId) : '—',...(row.kind === 'attendance' ? [] : [scan.quantity ?? 1]),prettyDate(scan.at),
      ...(returning ? [t(scan.returnCondition === 'ok' ? 'returnNormal' :
        scan.returnCondition === 'damaged' ? 'returnDamaged' : 'healthUnknown')] : []),
    ]);
    const evidence = detail.archived && reachable
      ? t('backupDelivered')+(knownDate(detail.backupAcknowledgedAt) ? ' · '+prettyDate(detail.backupAcknowledgedAt) : '')
      : t('healthUnknown');
    const workflowSummary = row.kind === 'inventory' ? t('found')+' · '+(detail.found ?? '—')+' / '+
      (detail.expectedCount ?? detail.expected?.length ?? '—') : row.kind === 'attendance' ?
        displayName('subjects',detail.subjectId)+' · '+detail.occurrence : t(row.action);
    content.replaceChildren(element('p',workflowSummary),element('p',t('teacher')+' · '+displayName('people',detail.teacherId)),
      element('p',t('saved')+' · '+evidence),table(headings,records));
    if (reply.nextOffset != null && reply.history.some(entry => entry.id === row.id)) content.append(
      button('nextHistory',() => load(reply.nextOffset),'secondary'));
  }
  await load(0);
  if (client !== api) return;
  document.body.append(dialog);
  dialog.showModal();
}
function historyView() {
  const scopes = [['',t('allHistory')],
    ...options('people').map(([id,label]) => ['personId:'+id,label+' · '+id]),
    ...options('items').map(([id,label]) => ['itemId:'+id,label+' · '+id])];
  const scope = select('scope','historyScope',scopes,historyScope);
  scope.querySelector('select').required = false;
  const lookup = form([select('kind','kind',choices(['attendance','loans','inventory']),historyType),scope],
    'filter',async data => {
      historyType = data.get('kind'); historyScope = data.get('scope');
      historyOffset = 0; await updateView();
    });
  const rows = (history?.history ?? []).filter(row => row.kind === historyType);
  return panel(lookup,table(['action','teacher','count','closedAt','historyDetails'],rows.slice().reverse().map(row => [
      row.action ? t(row.action) : '—',displayName('people',row.teacherId),
      row.found ?? row.unitCount ?? row.recordCount ?? row.records.length,prettyDate(row.closedAt),
      button('historyDetails',() => historyDetail(row),'secondary'),
    ])),...(history?.nextOffset != null ? [button('nextHistory',async () => {
      historyOffset = history.nextOffset; await updateView();
    },'secondary')] : []),
    ...(historyType === 'loans' ? [element('h2',t('outstanding')),table(['items','borrower','quantity','checkIn'],
      (history?.loans ?? []).map(row => [displayName('items',row.itemId),displayName('people',row.personId),row.quantity ?? 1,prettyDate(row.at)]))] : []));
}
const wholeMinutes = seconds => Math.floor(Math.max(0,seconds)/60);
function activityDuration(seconds) {
  const minutes = wholeMinutes(seconds);
  return Math.floor(minutes/60)+' '+t('hourUnit')+' '+minutes%60+' '+t('minuteUnit');
}
function equipmentReport() {
  const wrapper = element('details',undefined,'setup-help');
  wrapper.append(element('summary',t('equipmentReport')));
  const consistent = () => reachable && loanAvailability && loanAvailability.revision === state?.loanRevision;
  const keys = ['id','items','quantity','equipmentLoaned','equipmentDamaged','equipmentAvailable',...(stockIssueEnabled() ? ['issuedQuantity'] : [])];
  const rows = () => (catalog?.items ?? []).filter(item => item.active !== false && !item.deleted).map(item => {
    const total = (item.quantity ?? 1)-(item.issuedQuantity ?? 0);
    const bad = item.damagedQuantity ?? (item.condition === 'damaged' ? total : 0);
    const loaned = consistent() ? loanAvailability.counts.get(item.id) ?? 0 : '—';
    return [item.id,rowName(item),total,loaned,bad,typeof loaned === 'number' ? total-bad-loaned : '—',
      ...(stockIssueEnabled() ? [item.issuedQuantity ?? 0] : [])];
  });
  const pageSize = 48;
  let offset = 0;
  const body = element('div');
  const draw = () => {
    const data = rows();
    body.replaceChildren(table(keys,data.slice(offset,offset+pageSize)));
    if (offset) body.append(button('previousItems',() => { offset -= pageSize; draw(); },'secondary'));
    if (offset+pageSize < data.length) body.append(button('nextItems',() => { offset += pageSize; draw(); },'secondary'));
  };
  wrapper.append(body,button('exportEquipmentXlsx',async () => {
    const client = api;
    const epoch = client.dataEpoch;
    const records = await client.request('catalog');
    if (client !== api) return;
    if (epoch && records.registryEpoch !== epoch) throw new Error('DATA_EPOCH_CHANGED');
    useCatalog(records);
    await refresh();
    if (client !== api || client.dataEpoch !== epoch || !consistent()) throw new Error('LOAN_CHANGED');
    draw();
    download(workbook([keys.map(t),...rows()]),'campus-rfid-equipment.xlsx',xlsxType);
  },'secondary'));
  draw();
  return wrapper;
}
function reportView() {
  const all = (name,caption,rows) => {
    const field = select(name,caption,[['',t('allHistory')],...rows],filter[name] ?? '');
    field.querySelector('select').required = false;
    return field;
  };
  const filters = form([input('year','year',filter.year ?? '', 'number',true),
    input('term','term',filter.term ?? '', 'number',true),all('subjectId','subject',options('subjects')),
    all('personId','name',options('people'))],'filter',async data => {
    const next = Object.fromEntries([...data].filter(([,value]) => value));
    const year = Number(next.year),term = Number(next.term);
    if (next.year && (!Number.isInteger(year) || year < 2000 || year > 2999) ||
        next.term && (!Number.isInteger(term) || term < 1 || term > 3)) throw new Error('INVALID_TERM');
    const reload = filter.year !== next.year || filter.term !== next.term || !report;
    filter = next;
    reportPage = 0;
    if (reload) {
      report = undefined;
      render();
      await updateView();
    } else render();
  });
  const person = id => !filter.personId || filter.personId === id;
  const subject = id => !filter.subjectId || filter.subjectId === id;
  const rounds = (report?.attendance ?? []).filter(round => subject(round.subjectId));
  const totals = new Map();
  let inCount = 0, knownInCount = 0, pairedCount = 0, absentCount = 0;
  const withoutRoster = rounds.filter(round => round.rosterKnown === false);
  const rows = rounds.flatMap(round => {
    const present = round.present.filter(row => person(row.personId));
    const absent = round.absent.filter(person);
    inCount += present.length;
    if (round.rosterKnown !== false) knownInCount += present.length;
    absentCount += absent.length;
    const activity = (round.subjectKind ?? catalogRow('subjects',round.subjectId)?.kind) === 'activity';
    for (const row of present) {
      if (row.out) pairedCount++;
      if (activity && row.durationSeconds != null) {
        totals.set(row.personId,(totals.get(row.personId) ?? 0)+row.durationSeconds);
      }
    }
    return [
      ...present.map(row => [round.subjectName,round.occurrence,row.name,row.late ? t('late') : t('present'),
        prettyDate(row.at),prettyDate(row.out),row.durationSeconds == null ? '—' : wholeMinutes(row.durationSeconds),round.roundId ?? '—']),
      ...absent.map(id => [round.subjectName,round.occurrence,displayName('people',id),t('absent'),'—','—','—',round.roundId ?? '—']),
    ];
  });
  const unmatched = (report?.unmatchedExits ?? []).filter(row => subject(row.subjectId) && person(row.personId));
  const activityHours = filter.subjectId ? [...totals].map(([personId,durationSeconds]) => ({personId,durationSeconds})) :
    (report?.activityHours ?? []).filter(row => person(row.personId));
  const exportRows = [[...['type','subject','reportOccurrence','name','recordStatus','checkIn','checkOut','minutes','reportRoundId'].map(t)],
    ...rows.map(row => [t('attendance'),...row]),
    ...withoutRoster.map(round => [t('attendance'),round.subjectName,round.occurrence,'—',
      t('unassignedRoster'),'—','—','—',round.roundId ?? '—']),
    ...unmatched.map(row => [t('unmatched'),displayName('subjects',row.subjectId),row.occurrence,
      displayName('people',row.personId),'—','—',prettyDate(row.at),'—',row.roundId ?? '—']),
    ...activityHours.map(row => [t('hours'),'—','—',displayName('people',row.personId),
      '—','—','—',activityDuration(row.durationSeconds ?? Math.round(row.hours*3600000)/1000),'—']),
  ];
  const exports = element('div',undefined,'actions');
  const checkedDownload = async (format,name,mime) => {
    const epoch = api.dataEpoch;
    if (epoch) {
      const current = await refresh();
      if (!current || current.registryEpoch !== epoch || current.resetPending) throw new Error('DATA_EPOCH_CHANGED');
    }
    download(await format(),name,mime);
  };
  exports.append(button('exportXlsx',() => checkedDownload(() => workbook(exportRows),'campus-rfid-report.xlsx',xlsxType),'secondary'),
    button('exportCsv',() => checkedDownload(() => csv(exportRows),'campus-rfid-report.csv','text/csv;charset=utf-8'),'secondary'),
    button('exportPdf',() => checkedDownload(() => reportPdf(t('reports'),exportRows),'campus-rfid-report.pdf','application/pdf'),'secondary'));
  const size = 100;
  const length = Math.max(rows.length,unmatched.length,activityHours.length);
  reportPage = Math.min(reportPage,Math.floor(Math.max(0,length-1)/size));
  const slice = entries => entries.slice(reportPage*size,(reportPage+1)*size);
  const paging = element('div',undefined,'actions');
  if (reportPage) paging.append(button('previousItems',() => { reportPage--; render(); },'secondary'));
  if ((reportPage+1)*size < length) paging.append(button('nextItems',() => { reportPage++; render(); },'secondary'));
  const scoped = Boolean(filter.subjectId || filter.personId);
  const count = knownInCount+absentCount;
  const rate = count ? Math.round(100*knownInCount/count) : undefined;
  const rateLabel = element('p',t('attendanceRate')+' · '+(rate === undefined ? '—' : rate+'%'));
  if (rate !== undefined) {
    const progress = element('progress');
    progress.setAttribute('aria-label',t('attendanceRate'));
    progress.max = count;
    progress.value = knownInCount;
    rateLabel.append(progress);
  }
  return panel(...(quantityEnabled() ? [equipmentReport()] : []),filters,attendanceCounts(scoped ? inCount : report?.checkInCount,
    scoped ? pairedCount+unmatched.length : report?.checkOutCount),rateLabel,
    ...(withoutRoster.length ? [element('p',t('reportRosterUnknown'))] : []),...(report ? [exports] : []),paging,
    table(['subject','occurrence','name','role','checkIn','checkOut','minutes'],slice(rows).map(row => row.slice(0,-1))),
    element('h2',t('unmatched')),table(['subject','occurrence','name','checkOut'],slice(unmatched).map(row => [
      displayName('subjects',row.subjectId),row.occurrence,displayName('people',row.personId),prettyDate(row.at),
    ])),
    element('h2',t('hours')),table(['name','hours'],slice(activityHours).map(row => [
      displayName('people',row.personId),activityDuration(row.durationSeconds ?? Math.round(row.hours*3600000)/1000),
    ])));
}
let backupAttempt;
function showBackupUnconfirmed() {
  if (!backupAttempt || backupAttempt.unconfirmed) return;
  backupAttempt.unconfirmed = true;
  status('backupOutcomeUnknown',false,undefined,{sticky:true});
}
function observeBackup(sync) {
  if (!backupAttempt || !sync) return;
  if (sync.attempt !== backupAttempt.id) {
    if (backupAttempt.accepted) showBackupUnconfirmed();
    return;
  }
  if (sync.sending || sync.phase === 'running') return;
  const {total,delivered,failed,pending,phase} = sync;
  if (![total,delivered,failed,pending].every(value => Number.isSafeInteger(value) && value >= 0) ||
      !total || delivered+failed > total) { showBackupUnconfirmed(); return; }
  if (phase === 'complete' && delivered === total && failed === 0) {
    status('backupOutcomeComplete',false,undefined,{duration:2000,details:[['acknowledged',delivered]]});
  } else if (phase === 'failed' || phase === 'paused') {
    status(delivered ? 'backupOutcomePartial' : phase === 'paused' ? 'backupPaused' : 'backupOutcomeFailed',
      !delivered && phase === 'failed',undefined,{sticky:true,details:[['acknowledged',delivered],['backupFailedCount',failed],['pending',pending]]});
  } else { showBackupUnconfirmed(); return; }
  backupAttempt = undefined;
}
function backupEvidence(sessionOnly = false) {
  const summary = element('p',undefined,'backup-evidence');
  summary.dataset.backupEvidence = sessionOnly ? 'local' : 'summary';
  return summary;
}
function updateBackupEvidence() {
  const sync = state?.sync;
  for (const notice of screen.querySelectorAll('[data-backup-evidence]')) {
    const local = notice.dataset.backupEvidence === 'local';
    notice.hidden = local && !lastLocalSave;
    if (notice.hidden) continue;
    if (local) {
      const phase = reachable && sync?.tracked?.id === lastLocalSave ? sync.tracked.phase : 'unknown';
      const labels = {queued:'backupQueued',sending:'backupSending',retry:sync?.phase === 'failed' ? 'BACKUP_PENDING' : 'backupRetryWait',
        acknowledged:'backupDelivered',unknown:'healthUnknown'};
      notice.textContent = t('saved')+' · '+t(labels[phase] ?? 'healthUnknown');
    } else {
      const phase = !reachable || !sync ? 'healthUnknown' : sync.sending ? 'backupSending' :
        sync.phase === 'failed' ? 'BACKUP_PENDING' : sync.phase === 'paused' ? 'backupPaused' :
        sync.retryInSeconds > 0 ? 'backupRetryWait' : sync.pending > 0 ? 'backupQueued' : 'healthQueueEmpty';
      notice.textContent = t(phase)+' · '+t('pending')+' '+(reachable ? sync?.pending ?? '—' : '—')+
        ' · '+t('acknowledged')+' '+(sync?.acknowledged ?? '—');
    }
  }
  for (const notice of screen.querySelectorAll('[data-backup-time]')) {
    const at = sync?.lastAcknowledgedAt;
    notice.textContent = t('lastBackup')+' · '+(knownDate(at) ? prettyDate(at) : t('timeUnknown'));
  }
  const progress = screen.querySelector('[data-manual-backup-progress]');
  if (progress) {
    const total = sync?.total;
    progress.hidden = !reachable || !Number.isSafeInteger(total) || total <= 0;
    if (!progress.hidden) {
      const {bar,label} = progress;
      bar.max = total;
      bar.value = sync.delivered;
      label.textContent = t('acknowledged')+' '+sync.delivered+' / '+total+' · '+t('backupFailedCount')+' '+sync.failed;
    }
    const warning = screen.querySelector('[data-manual-backup-warning]');
    warning.hidden = !reachable || !(sync?.pending >= 20 ||
      (state.storage?.limit > 0 && state.storage.bytes / state.storage.limit >= 0.8) ||
      (state.storage?.filesystemCapacity > 0 && state.storage.filesystemBytes / state.storage.filesystemCapacity >= 0.8));
    const start = screen.querySelector('[data-manual-backup-start]');
    start.disabled = !reachable || sync?.sending || Boolean(state.session || capture || sessionRecovery || registryUncertain);
    start.textContent = t(sync?.phase === 'failed' ? 'retry' : 'backupAll');
  }
  if (!flash.hidden && flash.dataset.message === 'backupRequested' && reachable && sync?.pending === 0) flash.hidden = true;
}
function backup() {
  const manual = state.capabilities?.includes('manual-backup');
  const start = button(manual ? 'backupAll' : 'retry',async () => {
    if (state.session || capture || sessionRecovery || registryUncertain) {
      if (manual) throw new Error('BACKUP_NOT_IDLE');
    }
    const correlated = manual && state.capabilities.includes('backup-attempt');
    const id = correlated ? Array.from(crypto.getRandomValues(new Uint8Array(16)),byte => byte.toString(16).padStart(2,'0')).join('') : undefined;
    if (id) backupAttempt = {id};
    let result;
    try {
      result = await api.request(manual ? 'sync/start' : 'sync/retry',id ? {attempt:id} : {});
    } catch (error) {
      if (id && error.message === 'CONNECTION_FAILED') {
        showBackupUnconfirmed();
        wakeEventPoll?.();
        return;
      }
      if (id) backupAttempt = undefined;
      throw error;
    }
    if (manual && result.scheduled) {
      state.sync = {...state.sync,sending:true,phase:'running',total:result.pending,delivered:0,failed:0};
      if (!id || result.attempt === id) {
        if (id) backupAttempt.accepted = true;
        status('backupStarted');
      }
      else showBackupUnconfirmed();
    } else {
      backupAttempt = undefined;
      status(result.scheduled ? 'backupRequested' : 'backupOutcomeEmpty');
    }
    wakeEventPoll?.();
    updateBackupEvidence();
  });
  if (!manual) return panel(backupEvidence(),backupEvidence(true),backupTimestamp(),start);
  start.dataset.manualBackupStart = '';
  const progress = element('div');
  progress.dataset.manualBackupProgress = '';
  progress.bar = element('progress');
  progress.bar.setAttribute('aria-label',t('backupProgress'));
  progress.label = element('p');
  progress.append(progress.bar,progress.label);
  const warning = element('p',t('backupCapacity'));
  warning.dataset.manualBackupWarning = '';
  return panel(backupEvidence(),backupEvidence(true),backupTimestamp(),progress,warning,start);
}
function backupTimestamp() {
  const time = element('p',undefined,'muted');
  time.dataset.backupTime = '';
  return time;
}
function decoratedButton(key, label, run, style, iconStyle) {
  const out = button(key,() => run(out),style);
  const icon = uiIcon(key === 'connection' ? 'settings' : key,iconStyle);
  icon.dataset.routeIcon = key;
  out.dataset.destination = key;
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
    if (name === 'healthDevice') item.dataset.readerHealth = '';
    const dot = element('span',undefined,'health-dot '+tone);
    dot.setAttribute('aria-hidden','true');
    item.append(dot,element('strong',t(name)),element('span',t(value),'health-value'));
    list.append(item);
  };

  const connection = connectionLabel();
  add('healthDevice',connection,connectionTone(connection));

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
  if (sync?.sending) add(backupName,'backupSending','waiting');
  else if (sync?.retryInSeconds > 0) add(backupName,'backupRetryWait','waiting');
  else if (sync?.pending > 0) add(backupName,'pending','waiting');
  else if (sync?.pending === 0 && sync.acknowledged > 0) add(backupName,'healthBackupAcknowledged','ready');
  else if (sync?.pending === 0) add(backupName,'healthQueueEmpty');
  else add(backupName,'healthUnknown');
  return list;
}

function home() {
  const body = element('div');
  if (!api && !pendingReconnect) {
    body.append(panel(element('p',t('homeSetupHint')),button('setupStart',() => navigate('setup'),'secondary')));
  }
  const tiles = element('div',undefined,'tiles');
  for (const key of modules) tiles.append(decoratedButton(key,key,trigger => navigate(key,trigger),'tile '+key,'module-icon'));
  body.append(deviceHealth());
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
  body.append(panel(element('h2',t('deviceSummary')),counts,backupEvidence(),backupEvidence(true),backupTimestamp(),decoratedButton('backup','backup',trigger => navigate('backup',trigger),'secondary','button-icon')));
  return body;
}
function connectionLabel() {
  if (!navigator.onLine) return 'offlineDevice';
  const lease = selectedLease();
  if (lease && (!lease.active || lease.yielding)) return 'READER_STANDBY';
  if (pendingReconnect || reconnectProbe || profileSwitching) return 'reconnecting';
  return reachable ? 'connected' : api ? 'connectionStale' : 'offlineDevice';
}
function connectionTone(label) {
  return label === 'connected' ? 'ready' : label === 'offlineDevice' ? 'problem' : 'waiting';
}
function compatibility() {
  if (!api || !reachable || !api.readerAllowed() || reconnectProbe || !navigator.onLine) return 'unknown';
  const mode = readerCompatibility(state);
  return epochUnverified && mode !== 'incompatible' ? 'unknown' : mode;
}

function updateWorkConnection() {
  const compatibilityBadge = document.querySelector('#reader-compatibility');
  const mode = compatibility();
  const caption = {unknown:'readerUnknown',incompatible:'readerIncompatible',compatible:'readerCompatible',legacy:'readerLegacy'}[mode];
  if (compatibilityBadge.dataset.mode !== mode || compatibilityBadge.textContent !== t(caption)) {
    compatibilityBadge.dataset.mode = mode;
    compatibilityBadge.textContent = t(caption);
    compatibilityBadge.title = t(mode === 'incompatible' ? 'READER_INCOMPATIBLE' :
      mode === 'unknown' ? 'READER_UNVERIFIED' : caption);
  }
  const label = connectionLabel();
  const mark = document.querySelector('#work-connection');
  if (mark) {
    mark.textContent = t(label);
    mark.classList.toggle('stale',label !== 'connected');
  }
  const health = screen.querySelector('[data-reader-health]');
  if (health) {
    health.querySelector('.health-value').textContent = t(label);
    health.querySelector('.health-dot').className = 'health-dot '+connectionTone(label);
  }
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
  const update = document.querySelector('#shell-update');
  update.textContent = t('shellUpdate');
  const nav = document.querySelector('#nav');
  if (!nav.querySelector('.dock-link')) nav.append(...dock.map(key =>
    decoratedButton(key,key === 'connection' ? 'settings' : key,trigger => navigate(key,trigger),'dock-link','nav-icon')));
  const selected = dock.includes(page) ? page : subRoutes.has(page) ? 'connection' : 'home';
  nav.dataset.selected = selected;
  for (const link of nav.querySelectorAll('.dock-link')) {
    const key = link.dataset.destination;
    link.lastElementChild.textContent = t(key === 'connection' ? 'settings' : key);
    if (key === selected) link.setAttribute('aria-current','page');
    else link.removeAttribute('aria-current');
  }
  updateDock(nav,selected);
  const view = {home,connection,setup:firstSetup,registry,history:historyView,reports:reportView,backup};
  let body;
  if (!api && !['home','connection','setup'].includes(page)) body = panel(element('p',t('connectFirst')),button('setupStart',() => navigate('setup')));
  else if (page === 'registry' && readerCompatibility(state) === 'incompatible') body = registry();
  else if (api && catalogPages.has(page) && !catalog) body = catalogLoading
    ? panel(element('p',t('catalogLoading')))
    : panel(button('catalogLoad',showPageData));
  else if (['attendance','loans','inventory'].includes(page)) body = workflows(page);
  else body = view[page]();
  body.classList.add('page-body');
  const heading = element('h1',t(page === 'connection' ? 'settings' : page === 'setup' ? 'setupStart' : page));
  if (page === 'home') screen.replaceChildren(heading,body);
  else {
    const title = element('div',undefined,'page-heading');
    const back = element('button',undefined,'secondary page-back');
    back.type = 'button';
    const arrow = element('span','←');
    arrow.setAttribute('aria-hidden','true');
    back.setAttribute('aria-label',t('back'));
    back.append(arrow);
    back.addEventListener('click',event => { if (event.detail <= 1) backWithinApp(); });
    const connectionMark = element('span',undefined,'work-connection');
    connectionMark.id = 'work-connection';
    connectionMark.setAttribute('role','status');
    const icon = uiIcon(page === 'connection' ? 'settings' : page === 'setup' ? 'wifi' : page,'toolbar-icon');
    icon.dataset.routeIcon = 'toolbar-'+page;
    title.append(back,heading,icon);
    screen.replaceChildren(title,connectionMark,body);
  }
  updateSessionRecovery();
  updateRegistryRecovery();
  updateWorkConnection();
  updateBackupEvidence();
  updateStandbyNotice();
  if (selection) {
    const search = screen.querySelector('[data-equipment-search]');
    search?.focus({preventScroll:true});
    search?.setSelectionRange(...selection);
  }
}
document.querySelector('#language').addEventListener('click',() => {
  language = language === 'th' ? 'en' : 'th';
  localStorage.setItem('campus-language',language);
  if (!flash.hidden) updateToast();
  if (scanPopup?.isConnected) {
    const scan = popupScan;
    clearScanFeedback();
    scanFeedback(scan);
  }
  render();
});
document.addEventListener('visibilitychange',() => {
  if (document.hidden) {
    takeoverRequest?.abort();
    backgroundRequest?.controller.abort();
    void selectedLease()?.yield();
  } else if (selectedLease()?.active) wakeEventPoll?.();
  else if (selectedLease()) void claimVisibleReader();
  else if (!api) void reconnectOnLaunch();
});
window.addEventListener('pagehide',() => {
  takeoverRequest?.abort();
  void selectedLease()?.yield();
});
window.addEventListener('pageshow',event => {
  if (event.persisted && !document.hidden) void claimVisibleReader();
});
window.addEventListener('offline',() => {
  backgroundRequest?.controller.abort();
  reachable = false;
  showBackupUnconfirmed();
  updateWorkConnection();
  redrawEquipment?.();
  updateBackupEvidence();
  if (page === 'home') render();
});
window.addEventListener('online',() => {
  if (selectedLease() && !selectedLease().active) void claimVisibleReader();
  else if (api) wakeEventPoll?.();
  else if (launchRetry) {
    clearTimeout(launchRetry);
    void reconnectOnLaunch(true);
  }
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
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').then(registration => {
  const announce = () => {
    if (registration.waiting && navigator.serviceWorker.controller) document.querySelector('#shell-update').hidden = false;
  };
  announce();
  registration.addEventListener('updatefound',() => registration.installing?.addEventListener('statechange',announce));
}).catch(() => {});
