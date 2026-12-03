export const platforms = ['android','ios','ipados','windows'];

export function detectPlatform(device) {
  const agent = device.userAgent ?? '';
  const platform = device.userAgentData?.platform ?? device.platform ?? '';
  if (/iPad/i.test(agent) || (/Mac/i.test(platform || agent) && device.maxTouchPoints > 1)) return 'ipados';
  if (/iPhone|iPod/i.test(agent)) return 'ios';
  if (/Android/i.test(agent + platform)) return 'android';
  if (/Windows|^Win/i.test(agent + platform) || /^Win/i.test(platform)) return 'windows';
  return '';
}

export function certificateBytes(pem) {
  const match = /^-----BEGIN CERTIFICATE-----\s+([A-Za-z0-9+/=\s]+)-----END CERTIFICATE-----\s*$/.exec(pem);
  if (!match) throw new Error('INVALID_PROFILE');
  try {
    return Uint8Array.from(atob(match[1].replace(/\s/g,'')), char => char.charCodeAt(0));
  } catch {
    throw new Error('INVALID_PROFILE');
  }
}
