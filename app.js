import {HttpTransport} from './transport.js';
import {copy} from './i18n.js';

const pages = ['home','attendance','loans','inventory','registry','history','reports','connection','backup'];
let language = localStorage.getItem('campus-language') === 'en' ? 'en' : 'th';
let page = 'home';
let api;
let state;
let catalog;
let eventLoop;
let entity = 'subjects';
let selectedRow;
let report;
let history;
let filter = {};
const screen = document.querySelector('#screen');
const flash = document.querySelector('#flash');
const t = key => copy[key]?.[language === 'en' ? 1 : 0] ?? String(key);
const empty = () => element('p',t('noRows'),'muted');
const rowName = row => language === 'en' ? row?.nameEn ?? row?.name : row?.name;
const displayName = (entity, id) => rowName(catalog?.[entity]?.find(row => row.id === id)) ?? id;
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
  flash.textContent = t(message);
  flash.classList.toggle('error',error);
  flash.hidden = false;
}
async function act(run) {
  try { await run(); } catch (err) { status(err.message,true); }
}
function button(key, run, cls) {
  const out = element('button',t(key),cls);
  out.type = 'button';
  out.addEventListener('click', async () => {
    out.disabled = true;
    try { await act(run); } finally { out.disabled = false; }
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
  out.addEventListener('submit', async event => {
    event.preventDefault();
    submitButton.disabled = true;
    try { await act(() => submit(new FormData(out))); }
    finally { submitButton.disabled = false; }
  });
  return out;
}
function table(headers, rows) {
  if (!rows.length) return empty();
  const holder = element('div',undefined,'scroll');
  const grid = element('table');
  const headings = grid.createTHead().insertRow();
  for (const header of headers) {
    const th = element('th',t(header));
    th.scope = 'col';
    headings.append(th);
  }
  const body = grid.createTBody();
  for (const row of rows) {
    const line = body.insertRow();
    for (const value of row) {
      const cell = line.insertCell();
      if (value instanceof Node) cell.append(value);
      else cell.textContent = value ?? '—';
    }
  }
  holder.append(grid);
  return holder;
}

async function refresh(client = api, reloadCatalog = false) {
  const [current, records] = await Promise.all([
    client.request('status'), reloadCatalog ? client.request('catalog') : Promise.resolve(catalog),
  ]);
  if (client === api) { state = current; catalog = records; }
}
async function updateView() {
  if (page === 'history') history = await api.request('history');
  if (page === 'reports') {
    const query = new URLSearchParams(filter).toString();
    report = await api.request('report' + (query ? '?' + query : ''));
  }
  render();
}
async function navigate(next) {
  flash.hidden = true;
  page = next;
  render();
  if (api && ['history','reports'].includes(page)) await updateView();
}
async function watch(client, signal) {
  let cursor = 0;
  while (!signal.aborted && client === api) {
    try {
      const querySignal = AbortSignal.any([signal,AbortSignal.timeout(21000)]);
      const feed = await client.request('events?after=' + cursor, undefined, querySignal);
      cursor = feed.cursor;
      if (signal.aborted || client !== api) return;
      if (!feed.events.length && !feed.reset) {
        await new Promise(resolve => setTimeout(resolve,750));
        continue;
      }
      const changed = feed.reset || feed.events.some(event => event.type === 'registry.changed');
      const wasActive = state?.session;
      await refresh(client,changed);
      if (signal.aborted || client !== api) return;
      const rejection = feed.events.at(-1);
      if (wasActive && rejection?.type === 'scan.rejected') status(rejection.data.code,true);
      if (wasActive && !state.session && feed.events.some(event => event.type === 'session.closed')) status('saved');
      if (['home','connection','backup','history','reports'].includes(page) ||
          (['attendance','loans','inventory'].includes(page) && (wasActive || state.session))) await updateView();
    } catch {
      if (signal.aborted) return;
      await new Promise(resolve => setTimeout(resolve,3000));
    }
  }
}
function connection() {
  if (api) return panel(
    element('h2',t('connected')), element('p',state.device.hostname + ' · ' + state.device.ip),
    button('disconnect', () => {
      eventLoop?.abort(); api = state = catalog = history = report = selectedRow = undefined;
      filter = {}; render();
    },'secondary'));
  const suggested = ['127.0.0.1','localhost','[::1]'].includes(location.hostname) ? location.origin : '';
  return panel(element('p',t('hint'),'muted'), form([
    input('endpoint','endpoint',suggested,'url'), input('credential','credential','','password'),
  ], 'connect', async data => {
    const candidate = new HttpTransport(data.get('endpoint'),data.get('credential'));
    const [current, records] = await Promise.all([candidate.request('status'),candidate.request('catalog')]);
    api = candidate; state = current; catalog = records;
    eventLoop?.abort();
    eventLoop = new AbortController();
    status('connected');
    await navigate('home');
    void watch(candidate,eventLoop.signal);
  }));
}
function workflows(kind) {
  const session = state.session;
  if (session && session.kind !== kind) {
    return panel(element('p',t('another')),button(session.kind, () => navigate(session.kind)));
  }
  if (!session) {
    const fields = kind === 'attendance'
      ? [select('subjectId','subject',options('subjects')),select('action','action',choices(['in','out'])),
          input('occurrence','occurrence'),input('startsAt','starts','','datetime-local')]
      : [select('categoryId','category',options('categories'))];
    if (kind === 'loans') fields.push(select('mode','borrower',choices(['teacher','student'])),
      select('action','action',choices(['borrow','return'])));
    return panel(form(fields,'prepare',async data => {
      const value = {...Object.fromEntries(data),kind};
      if (value.startsAt) value.startsAt = new Date(value.startsAt).toISOString();
      await api.request('session/start',value); await refresh(); render();
    }));
  }
  const awaiting = session.stage === 'await_teacher';
  const prompt = awaiting ? 'scanTeacher' : kind === 'attendance' ? 'scanStudents' :
    session.mode === 'student' ? 'scanLoans' : 'scanItems';
  const parts = [element('h2',t(prompt)),element('p',t('count')+' · '+session.records.length)];
  if (kind === 'inventory' && !awaiting) {
    parts.push(element('p',t('found')+' · '+session.found+'   /   '+t('missing')+' · '+session.missing.length));
    if (session.missing.length) parts.push(element('p',session.missing.map(id => displayName('items',id)).join(', ')));
  }
  if (session.pendingItemId) parts.push(element('p',displayName('items',session.pendingItemId)));
  if (awaiting) parts.push(button('cancel',async () => {
    await api.request('session/cancel',{id:session.id}); await refresh(); render();
  },'secondary'));
  else if (kind === 'inventory' || session.mode === 'teacher') {
    parts.push(button('confirm',async () => {
      await api.request('session/confirm',{id:session.id}); await refresh(); render(); status('saved');
    }));
  }
  if (state.simulator && state.role === 'admin') {
    parts.push(element('h2',t('demo')),form([input('uid','uid')],'scan',async data => {
      const result = await api.request('sim/scan',{uid:data.get('uid')});
      await refresh(); render();
      if (result.transactionId) status('saved');
      else screen.querySelector('[name=uid]')?.focus();
    }));
  }
  return panel(...parts);
}
function registry() {
  const enabled = state.role === 'admin' ? ['people','cards','subjects','items','categories'] : ['subjects'];
  if (!enabled.includes(entity)) entity = 'subjects';
  const tabs = element('div',undefined,'actions');
  for (const type of enabled) tabs.append(button(type,() => {
    entity = type; selectedRow = undefined; render();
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
  if (state.role === 'admin') fields.push(select('operation','operation',choices(['save','suspend','delete']),'save'));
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
    record.active === false ? t('suspend') : '—',button('edit',() => {
      selectedRow = record; render(); screen.querySelector('[name=id]')?.focus();
    },'secondary'),
  ]);
  return panel(tabs,element('h2',t(entity)),edit,table(['id','name','operation','edit'],rows));
}
function historyView() {
  return panel(
    table(['kind','action','teacher','count','closedAt'],(history?.history ?? []).slice().reverse().map(row => [
      t(row.kind), row.action ? t(row.action) : '—',displayName('people',row.teacherId),row.records.length,prettyDate(row.closedAt),
    ])),
    element('h2',t('outstanding')),table(['items','borrower','checkIn'],(history?.loans ?? []).map(row => [
      displayName('items',row.itemId),displayName('people',row.personId),prettyDate(row.at),
    ])));
}
function reportView() {
  const filters = form([input('year','year',filter.year ?? '', 'number',true),
    input('term','term',filter.term ?? '', 'number',true)],'filter',async data => {
    filter = Object.fromEntries([...data].filter(([,value]) => value));
    await updateView();
  });
  const rows = (report?.attendance ?? []).flatMap(round => [
    ...round.present.map(row => [round.subjectName,round.occurrence,row.name,row.late ? t('late') : t('present'),
      prettyDate(row.at),prettyDate(row.out),row.durationSeconds == null ? '—' : (row.durationSeconds / 60).toFixed(1)]),
    ...round.absent.map(id => [round.subjectName,round.occurrence,displayName('people',id),t('absent'),'—','—','—']),
  ]);
  return panel(filters,table(['subject','occurrence','name','role','checkIn','checkOut','minutes'],rows),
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
  return panel(counts,button('retry',async () => {
    const result = await api.request('sync/retry',{}); await refresh(); render();
    status(result.error ?? (result.pending ? 'BACKUP_PENDING' : 'acknowledged'),Boolean(result.error || result.pending));
  }));
}
function home() {
  if (!api) return panel(element('p',t('connectFirst')),button('connect',() => navigate('connection')));
  const tiles = element('div',undefined,'tiles');
  for (const key of ['attendance','loans','inventory','backup']) tiles.append(button(key,() => navigate(key),'tile'));
  return panel(element('h2',state.device.hostname),element('p',t('storage')+' · '+state.storage.bytes+' / '+state.storage.limit+' B','muted'),tiles);
}
function render() {
  document.documentElement.lang = language;
  document.querySelector('#language').textContent = language === 'th' ? 'English' : 'ไทย';
  const nav = document.querySelector('#nav');
  nav.replaceChildren(...pages.map(key => {
    const link = button(key,() => navigate(key));
    if (key === page) link.setAttribute('aria-current','page');
    return link;
  }));
  const view = {home,connection,registry,history:historyView,reports:reportView,backup};
  let body;
  if (!api && !['home','connection'].includes(page)) body = home();
  else if (['attendance','loans','inventory'].includes(page)) body = workflows(page);
  else body = view[page]();
  screen.replaceChildren(element('h1',t(page)),body);
}
document.querySelector('#language').addEventListener('click',() => {
  language = language === 'th' ? 'en' : 'th'; localStorage.setItem('campus-language',language); render();
});
render();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
