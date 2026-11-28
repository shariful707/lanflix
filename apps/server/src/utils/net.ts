import os from 'node:os';

const VIRTUAL = /(virtual|vbox|vmware|vethernet|wsl|hyper-v|docker|loopback|npcap|teredo|isatap|zerotier|hamachi|tap-|tun)/i;

export interface LanAddress {
  name: string;
  address: string;
}

export function lanAddresses(): LanAddress[] {
  const out: LanAddress[] = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    if (!list || VIRTUAL.test(name)) continue;
    for (const a of list) {
      if (a.family !== 'IPv4' || a.internal) continue;
      if (a.address.startsWith('169.254.')) continue; // link-local / APIPA
      out.push({ name, address: a.address });
    }
  }
  // prefer typical home ranges first
  const rank = (ip: string) => (ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : ip.startsWith('172.') ? 2 : 3);
  return out.sort((a, b) => rank(a.address) - rank(b.address));
}

export function isLocalAddress(ip: string | undefined): boolean {
  if (!ip) return false;
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

export function deviceFromUA(ua: string | undefined): string {
  if (!ua) return 'Unknown device';
  const os = /iPhone/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua)
      ? 'iPad'
      : /Android/.test(ua)
        ? /Mobile/.test(ua)
          ? 'Android phone'
          : 'Android tablet/TV'
        : /Windows/.test(ua)
          ? 'Windows'
          : /Mac OS X/.test(ua)
            ? 'Mac'
            : /SMART-TV|Tizen|Web0S|webOS|BRAVIA|AFT/i.test(ua)
              ? 'Smart TV'
              : /Linux/.test(ua)
                ? 'Linux'
                : 'Device';
  const br = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\//.test(ua)
      ? 'Firefox'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'Browser';
  return `${br} on ${os}`;
}
