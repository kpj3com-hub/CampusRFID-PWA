import {calculateReport} from './report-engine.js';

const snapshots = new WeakMap();
export function forgetReportSnapshot(client) { snapshots.delete(client); }
const changed = () => new Error('REPORT_CHANGED');

function sameRegistry(left,right) {
  return left?.registryRevision === right.registryRevision && left.registryEpoch === right.registryEpoch;
}

async function readSnapshot(client, signal) {
  const previous = snapshots.get(client);
  const metadata = await client.request('report/data?meta=1&anchor='+(previous?.historyLength ?? 0),undefined,signal);
  const {historyLength,registryRevision,registryEpoch,tail,anchorId} = metadata;
  if (!Number.isSafeInteger(historyLength) || historyLength < 0 ||
      !Number.isSafeInteger(registryRevision) || registryRevision < -2147483648 ||
      (registryEpoch !== undefined && (typeof registryEpoch !== 'string' || !/^[0-9a-f]{32}$/.test(registryEpoch))) ||
      typeof tail !== 'string' || typeof anchorId !== 'string') throw changed();

  const canAppend = previous && previous.registryEpoch === registryEpoch &&
    previous.historyLength <= historyLength && previous.tail === anchorId;
  let index = canAppend ? previous.historyLength : 0;
  if (canAppend && index === historyLength && previous.registryRevision === registryRevision) return previous;
  let offset = 0;
  const appended = [];
  let round;
  while (index < historyLength) {
    const slice = await client.request('report/data?index='+index+'&offset='+offset,undefined,signal);
    if (slice.historyLength !== historyLength || !sameRegistry(slice,metadata) ||
        slice.tail !== tail || !Array.isArray(slice.parts)) throw changed();
    for (const part of slice.parts) {
      if (!Array.isArray(part.records) || !Array.isArray(part.roster)) throw changed();
      if (part.offset === 0) {
        round = {...part,kind:'attendance',roster:[],records:[]};
        appended.push(round);
      }
      if (!round || round.id !== part.id || part.offset !== round.roster.length+round.records.length) throw changed();
      round.roster.push(...part.roster);
      round.records.push(...part.records);
    }
    if (slice.next == null) break;
    const next = slice.next;
    if (!Number.isSafeInteger(next.index) || !Number.isSafeInteger(next.offset) || next.offset < 0 ||
        next.index >= historyLength || next.index < index ||
        (next.index === index && next.offset <= offset)) throw changed();
    ({index,offset} = next);
  }
  signal?.throwIfAborted();
  const snapshot = {historyLength,registryRevision,registryEpoch,tail,rounds:canAppend ?
    previous.rounds.concat(appended) : appended};
  snapshots.set(client,snapshot);
  return snapshot;
}

function computeReport(rounds,catalog,filter,signal) {
  const rows = rounds.reduce((sum,round) => sum+round.records.length+round.roster.length,0);
  if (typeof Worker === 'undefined' || (rows <= 500 && rounds.length < 40)) return calculateReport(rounds,catalog,filter);

  signal?.throwIfAborted();
  return new Promise((resolve,reject) => {
    const worker = new Worker(new URL('./report-worker.js',import.meta.url),{type:'module'});
    const finish = (finishPromise, value) => {
      worker.terminate();
      signal?.removeEventListener('abort',abort);
      finishPromise(value);
    };
    const abort = () => finish(reject,signal.reason);
    signal?.addEventListener('abort',abort,{once:true});
    worker.onmessage = ({data}) => finish(resolve,data);
    worker.onerror = () => finish(reject,new Error('REPORT_CHANGED'));
    worker.onmessageerror = () => finish(reject,new Error('REPORT_CHANGED'));
    try { worker.postMessage({rounds,catalog,filter}); }
    catch (error) { finish(reject,error); }
  });
}

export async function loadClientReport(client,catalog,filter,signal) {
  const snapshot = await readSnapshot(client,signal);
  const names = sameRegistry(catalog,snapshot) ? catalog : await client.request('catalog',undefined,signal);
  if (!sameRegistry(names,snapshot)) throw changed();
  const {people,subjects} = names;
  const result = await computeReport(snapshot.rounds,{people,subjects},filter,signal);
  return {result,catalog:names};
}
