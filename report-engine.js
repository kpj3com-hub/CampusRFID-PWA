export function calculateReport(history,catalog,{year,term} = {}) {
  const rounds = history.filter(row => row.kind === 'attendance' &&
    (!year || row.year === year) && (!term || row.term === term));
  const people = new Map(catalog.people.map(row => [row.id,row.name]));
  const subjects = new Map(catalog.subjects.map(row => [row.id,row.name]));
  const activities = new Map(), events = new Map(), summaries = new Map(), unmatchedExits = [];
  let checkInCount = 0, checkOutCount = 0;
  for (const [order,round] of rounds.entries()) {
    const entry = round.action === 'in';
    if (entry) checkInCount += round.records.length;
    else checkOutCount += round.records.length;
    const {subjectId,occurrence,year,term,id:roundId} = round;
    const identity = {subjectId,occurrence,year,term,roundId};
    const present = [];
    if (entry) {
      const seen = new Set(round.records.map(row => row.personId));
      const rosterKnown = round.rosterKnown !== false && Array.isArray(round.roster);
      summaries.set(roundId,{...identity,subjectKind:round.subjectKind,subjectName:subjects.get(subjectId) ?? subjectId,
        rosterKnown,present,absent:rosterKnown ? round.roster.filter(id => !seen.has(id)) : []});
    }
    for (const [scanOrder,record] of round.records.entries()) {
      const key = JSON.stringify([subjectId,year,term,occurrence,record.personId]);
      const value = entry ? {...record,name:people.get(record.personId) ?? record.personId,
        out:null,durationSeconds:null,late:Date.parse(record.at) > Date.parse(round.startsAt)} : {...record,...identity};
      if (entry) present.push(value);
      if (!events.has(key)) events.set(key,[]);
      events.get(key).push({entry,value,order,scanOrder,roundId,linkedInId:round.linkedInId,at:Date.parse(record.at),activity:round.subjectKind === 'activity'});
    }
  }
  for (const group of events.values()) {
    group.sort((a,b) => a.at-b.at || a.order-b.order || a.scanOrder-b.scanOrder);
    const queue = [];
    let oldest = 0;
    const eligible = new Map();
    for (const event of group) {
      if (event.entry) {
        if (Number.isFinite(event.at)) { queue.push(event); eligible.set(event.roundId,event); }
        continue;
      }
      while (oldest < queue.length && queue[oldest].value.out !== null) oldest++;
      const entry = event.linkedInId ? eligible.get(event.linkedInId) : queue[oldest];
      if (Number.isFinite(event.at) && entry) {
        eligible.delete(entry.roundId);
        const {personId} = entry.value;
        entry.value.out = event.value.at;
        entry.value.durationSeconds = (event.at-entry.at)/1000;
        if (entry.activity) activities.set(personId,(activities.get(personId) ?? 0)+entry.value.durationSeconds);
      } else unmatchedExits.push(event.value);
    }
  }
  return {attendance:[...summaries.values()],unmatchedExits,checkInCount,checkOutCount,
    activityHours:[...activities].map(([personId, seconds]) => ({personId,hours:seconds/3600,durationSeconds:seconds}))};
}
