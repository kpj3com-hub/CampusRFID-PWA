export function isRegistryEpoch(value) {
  return typeof value === 'string' && /^[0-9a-f]{32}$/.test(value);
}

// Reader capabilities are protocol evidence and do not identify its firmware build.
export function readerCompatibility(status) {
  if (!status || !['admin','operator'].includes(status.role) || !Object.hasOwn(status,'session')) return 'unknown';
  const caps = Array.isArray(status.capabilities) ? status.capabilities : [];
  const guided = ['guided-registry','student-groups','optional-roster'];
  const modern = status.epochRequired === true || guided.some(feature => caps.includes(feature));
  if (!caps.includes('registry')) return 'incompatible';
  const epoch = status.registryEpoch;
  if (epoch != null && !isRegistryEpoch(epoch)) return 'incompatible';
  if (!modern) return 'legacy';
  return guided.every(feature => caps.includes(feature)) && (status.epochRequired !== true || isRegistryEpoch(epoch)) ?
    'compatible' : 'incompatible';
}
