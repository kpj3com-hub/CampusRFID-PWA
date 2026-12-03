export function parseProfile(raw){
  const bad=()=>{throw new Error('INVALID_PROFILE')};
  if(typeof raw!=='string'||raw.length>16384)bad();
  let p;try{p=JSON.parse(raw)}catch{bad()}
  if(!p||typeof p!=='object'||Array.isArray(p)||Object.keys(p).sort().join(',')!=='certificate,credential,endpoint,role,version'||
    p.version!==1||!['admin','operator'].includes(p.role)||typeof p.endpoint!=='string'||!/^https:\/\/campus-[0-9a-f]{12}\.local$/.test(p.endpoint)||
    typeof p.credential!=='string'||!/^[0-9a-f]{64}$/.test(p.credential)||typeof p.certificate!=='string'||p.certificate.length>8192||
    !/^-----BEGIN CERTIFICATE-----\r?\n(?:[A-Za-z0-9+/=]+\r?\n)+-----END CERTIFICATE-----\r?\n?$/.test(p.certificate))bad();
  return {endpoint:p.endpoint,credential:p.credential,certificate:p.certificate,role:p.role};
}
export function verifyProfile(p,status){
  if(status?.simulator!==false||status?.role!==p.role||status?.device?.hostname!==p.endpoint.slice(8))throw new Error('PROFILE_MISMATCH');
}

const bytesToBase64 = bytes => btoa(String.fromCharCode(...bytes));
const base64ToBytes = value => Uint8Array.from(atob(value), character => character.charCodeAt(0));

async function profileKey(passphrase, salt, usage) {
  const material = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    {name:'PBKDF2', hash:'SHA-256', salt, iterations:600000},
    material, {name:'AES-GCM', length:256}, false, [usage],
  );
}

export async function sealProfile(profile, passphrase) {
  if (passphrase.length < 12) throw new Error('PROFILE_PASSPHRASE_SHORT');
  const raw = JSON.stringify({version:1,...profile});
  parseProfile(raw);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await profileKey(passphrase,salt,'encrypt');
  const ciphertext = await crypto.subtle.encrypt({name:'AES-GCM',iv},key,new TextEncoder().encode(raw));
  return JSON.stringify({
    version:1, salt:bytesToBase64(salt), iv:bytesToBase64(iv),
    ciphertext:bytesToBase64(new Uint8Array(ciphertext)),
  });
}

export async function openProfile(envelope, passphrase) {
  try {
    if (typeof envelope !== 'string' || envelope.length > 24000) throw new Error();
    const {version,salt,iv,ciphertext} = JSON.parse(envelope);
    const saltBytes = base64ToBytes(salt);
    const ivBytes = base64ToBytes(iv);
    if (version !== 1 || saltBytes.length !== 16 || ivBytes.length !== 12) throw new Error();
    const key = await profileKey(passphrase,saltBytes,'decrypt');
    const raw = await crypto.subtle.decrypt(
      {name:'AES-GCM',iv:ivBytes},key,base64ToBytes(ciphertext),
    );
    return new TextDecoder('utf-8',{fatal:true}).decode(raw);
  } catch {
    throw new Error('PROFILE_UNLOCK_FAILED');
  }
}
