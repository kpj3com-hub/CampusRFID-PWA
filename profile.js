const validEndpoint = value => typeof value === 'string' && /^https:\/\/campus-[0-9a-f]{12}\.local$/.test(value);
const validCredential = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

export function parseProfile(raw){
  const bad=()=>{throw new Error('INVALID_PROFILE')};
  if(typeof raw!=='string'||raw.length>16384)bad();
  let p;try{p=JSON.parse(raw)}catch{bad()}
  if(!p||typeof p!=='object'||Array.isArray(p)||Object.keys(p).sort().join(',')!=='certificate,credential,endpoint,role,version'||
    p.version!==1||!['admin','operator'].includes(p.role)||!validEndpoint(p.endpoint)||
    !validCredential(p.credential)||typeof p.certificate!=='string'||p.certificate.length>8192||
    !/^-----BEGIN CERTIFICATE-----\r?\n(?:[A-Za-z0-9+/=]+\r?\n)+-----END CERTIFICATE-----\r?\n?$/.test(p.certificate))bad();
  return {endpoint:p.endpoint,credential:p.credential,certificate:p.certificate,role:p.role};
}
export function verifyProfile(p,status){
  if(status?.simulator!==false||status?.role!==p.role||status?.device?.hostname!==p.endpoint.slice(8))throw new Error('PROFILE_MISMATCH');
}

const validOperatorCredential = value => typeof value === 'string' && /^[A-Za-z0-9_-]{24,128}$/.test(value);

export function isVerifiedOperator(profile,status) {
  return profile?.role === 'operator' && validEndpoint(profile.endpoint) &&
    validOperatorCredential(profile.credential) && status?.simulator === false &&
    status.role === 'operator' && status.device?.hostname === profile.endpoint.slice(8);
}

export function readRememberedOperator(raw) {
  if (!raw || raw.length > 256) return null;
  let data;
  try { data = JSON.parse(raw); } catch { return null; }
  if (!data || Object.keys(data).sort().join(',') !== 'auto,credential,endpoint' ||
      !validEndpoint(data.endpoint) || !validOperatorCredential(data.credential) || typeof data.auto !== 'boolean') return null;
  return {endpoint:data.endpoint,credential:data.credential,role:'operator',auto:data.auto};
}

export function rememberOperator(profile, status, auto = true) {
  if (!isVerifiedOperator(profile,status)) {
    throw new Error('PROFILE_MISMATCH');
  }
  return JSON.stringify({endpoint:profile.endpoint,credential:profile.credential,auto});
}
