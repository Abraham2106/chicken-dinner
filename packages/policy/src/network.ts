// Guardia de red para net.fetch. Valida esquema, credenciales, puerto y host de la URL con
// allowlist y denylist (comodines), y las direcciones IPv4 / IPv6 (las literales y las que
// devuelve un resolver DNS inyectable, para frenar DNS rebinding). Bloquea loopback, redes
// privadas, link-local, CGNAT, reservadas, documentación, multicast y metadata de nube
// (169.254.169.254, fd00:ec2::254). Parseo de IP, CIDR y clasificación hechos a mano.

import { compileGlob, type GlobMatcher } from './glob.ts';
import { PolicyError } from './types.ts';
import { lookup } from 'node:dns/promises';

export interface IpAddress {
  readonly family: 4 | 6;
  readonly bytes: readonly number[];
}

export interface Cidr {
  readonly address: IpAddress;
  readonly prefix: number;
}

export type AddressClass =
  | 'public'
  | 'loopback'
  | 'private'
  | 'link-local'
  | 'shared'
  | 'unspecified'
  | 'multicast'
  | 'reserved'
  | 'documentation'
  | 'metadata';

// IPv4 estricto: cuatro decimales de 0 a 255, sin ceros a la izquierda (evita octal ambiguo).
export function parseIPv4(text: string): number[] | null {
  const parts = text.split('.');
  if (parts.length !== 4) return null;
  const bytes: number[] = [];
  for (const part of parts) {
    if (!/^(0|[1-9][0-9]{0,2})$/.test(part)) return null;
    const n = Number(part);
    if (n > 255) return null;
    bytes.push(n);
  }
  return bytes;
}

// IPv6 completo o comprimido (::), con sufijo IPv4 embebido opcional. Devuelve 16 bytes.
export function parseIPv6(text: string): number[] | null {
  if (!text.includes(':')) return null;
  let body = text;
  const lastColon = body.lastIndexOf(':');
  const tail = body.slice(lastColon + 1);
  if (tail.includes('.')) {
    const v4 = parseIPv4(tail);
    if (v4 === null) return null;
    const [a = 0, b = 0, c = 0, d = 0] = v4;
    body = `${body.slice(0, lastColon + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const doubles = body.split('::').length - 1;
  if (doubles > 1) return null;
  let groups: string[];
  if (doubles === 1) {
    const [left = '', right = ''] = body.split('::');
    const l = left === '' ? [] : left.split(':');
    const r = right === '' ? [] : right.split(':');
    const fill = 8 - l.length - r.length;
    if (fill < 1) return null;
    groups = [...l, ...new Array<string>(fill).fill('0'), ...r];
  } else {
    groups = body.split(':');
  }
  if (groups.length !== 8) return null;
  const bytes: number[] = [];
  for (const group of groups) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(group)) return null;
    const n = parseInt(group, 16);
    bytes.push(n >> 8, n & 0xff);
  }
  return bytes;
}

export function parseIp(text: string): IpAddress | null {
  if (text.includes(':')) {
    const bytes = parseIPv6(text);
    return bytes === null ? null : { family: 6, bytes };
  }
  const bytes = parseIPv4(text);
  return bytes === null ? null : { family: 4, bytes };
}

// Forma canónica: IPv4 decimal; IPv6 en minúsculas con la racha más larga de ceros comprimida (RFC 5952).
export function formatIp(ip: IpAddress): string {
  if (ip.family === 4) return ip.bytes.join('.');
  const groups: number[] = [];
  for (let i = 0; i < 16; i += 2) groups.push(((ip.bytes[i] ?? 0) << 8) | (ip.bytes[i + 1] ?? 0));
  let bestStart = -1;
  let bestLength = 0;
  for (let i = 0; i < 8; ) {
    if (groups[i] !== 0) {
      i++;
      continue;
    }
    let j = i;
    while (j < 8 && groups[j] === 0) j++;
    if (j - i >= 2 && j - i > bestLength) {
      bestStart = i;
      bestLength = j - i;
    }
    i = j;
  }
  const hex = groups.map((g) => g.toString(16));
  if (bestStart < 0) return hex.join(':');
  return `${hex.slice(0, bestStart).join(':')}::${hex.slice(bestStart + bestLength).join(':')}`;
}

export function parseCidr(text: string): Cidr | null {
  const slash = text.indexOf('/');
  const address = parseIp(slash < 0 ? text : text.slice(0, slash));
  if (address === null) return null;
  const max = address.family === 4 ? 32 : 128;
  if (slash < 0) return { address, prefix: max };
  const raw = text.slice(slash + 1);
  if (!/^[0-9]{1,3}$/.test(raw)) return null;
  const prefix = Number(raw);
  return prefix <= max ? { address, prefix } : null;
}

export function ipInCidr(ip: IpAddress, cidr: Cidr): boolean {
  if (ip.family !== cidr.address.family) return false;
  let remaining = cidr.prefix;
  for (let i = 0; remaining > 0; i++) {
    const take = Math.min(8, remaining);
    const mask = (0xff << (8 - take)) & 0xff;
    if (((ip.bytes[i] ?? 0) & mask) !== ((cidr.address.bytes[i] ?? 0) & mask)) return false;
    remaining -= take;
  }
  return true;
}

interface ClassRow {
  cidr: Cidr;
  kind: AddressClass;
}

function buildTable(rows: ReadonlyArray<readonly [string, AddressClass]>): ClassRow[] {
  return rows.map(([text, kind]) => {
    const cidr = parseCidr(text);
    if (cidr === null) throw new Error(`CIDR interno inválido: ${text}`);
    return { cidr, kind };
  });
}

// El orden importa: la primera fila que contiene la dirección gana (metadata antes que privada).
const V4_TABLE = buildTable([
  ['169.254.169.254/32', 'metadata'],
  ['0.0.0.0/8', 'unspecified'],
  ['10.0.0.0/8', 'private'],
  ['100.64.0.0/10', 'shared'],
  ['127.0.0.0/8', 'loopback'],
  ['169.254.0.0/16', 'link-local'],
  ['172.16.0.0/12', 'private'],
  ['192.0.2.0/24', 'documentation'],
  ['192.0.0.0/24', 'reserved'],
  ['192.168.0.0/16', 'private'],
  ['198.18.0.0/15', 'reserved'],
  ['198.51.100.0/24', 'documentation'],
  ['203.0.113.0/24', 'documentation'],
  ['224.0.0.0/4', 'multicast'],
  ['240.0.0.0/4', 'reserved'],
]);

const V6_TABLE = buildTable([
  ['fd00:ec2::254/128', 'metadata'],
  ['::/128', 'unspecified'],
  ['::1/128', 'loopback'],
  ['fc00::/7', 'private'],
  ['fe80::/10', 'link-local'],
  ['ff00::/8', 'multicast'],
  ['2001:db8::/32', 'documentation'],
  ['100::/64', 'reserved'],
]);

// Direcciones IPv4 embebidas en IPv6: mapeadas (::ffff:a.b.c.d), compatibles (::a.b.c.d)
// y NAT64 (64:ff9b::/96). Se clasifican según la IPv4 que llevan.
function embeddedV4(bytes: readonly number[]): number[] | undefined {
  const tail = bytes.slice(12, 16);
  const head = bytes.slice(0, 12);
  const mapped = head.slice(0, 10).every((b) => b === 0) && head[10] === 0xff && head[11] === 0xff;
  const compatible = head.every((b) => b === 0);
  const nat64 = head[0] === 0x00 && head[1] === 0x64 && head[2] === 0xff && head[3] === 0x9b
    && head.slice(4).every((b) => b === 0);
  return mapped || compatible || nat64 ? tail : undefined;
}

export function classifyIp(ip: IpAddress): AddressClass {
  const table = ip.family === 4 ? V4_TABLE : V6_TABLE;
  for (const row of table) {
    if (ipInCidr(ip, row.cidr)) return row.kind;
  }
  if (ip.family === 4) return 'public';
  const embedded = embeddedV4(ip.bytes);
  if (embedded !== undefined) return classifyIp({ family: 4, bytes: embedded });
  // Global unicast es 2000::/3; el resto de IPv6 no enrutable en internet se trata como reservado.
  return ((ip.bytes[0] ?? 0) & 0xe0) === 0x20 ? 'public' : 'reserved';
}

export interface NetworkPolicy {
  // Patrones de host: "api.ejemplo.com", "*.ejemplo.com" (cualquier profundidad), "a*.ejemplo.com".
  allowHosts?: string[];
  denyHosts?: string[];
  // Por omisión solo https.
  schemes?: string[];
  // Puertos permitidos. Si se omite, cualquier puerto del esquema.
  ports?: number[];
  // Permite loopback, privadas, etc. El metadata de nube nunca se permite.
  allowPrivate?: boolean;
}

export type NetworkDenyCode =
  | 'invalid_url'
  | 'scheme'
  | 'credentials'
  | 'port'
  | 'invalid_host'
  | 'denied_host'
  | 'not_allowlisted'
  | 'private_address'
  | 'metadata_address'
  | 'resolution_failed';

export type NetworkVerdict =
  | { allowed: true; url: string; host: string; addresses: string[]; address: string | undefined }
  | { allowed: false; code: NetworkDenyCode; reason: string; url: string };

// Resuelve un host a sus direcciones (texto). Inyectable: en producción usa dns, en tests un mapa.
export type Resolver = (host: string) => Promise<string[]>;

export function createNodeResolver(): Resolver {
  return async (host) => {
    const rows = await lookup(host, { all: true, verbatim: true });
    return rows.map((row) => row.address);
  };
}

export interface NetworkGuard {
  check(url: string): Promise<NetworkVerdict>;
  checkRedirects(url: string, follow: (url: string) => Promise<string | undefined>, maxRedirects?: number): Promise<NetworkVerdict>;
}

const DEFAULT_PORTS: Record<string, number> = { https: 443, http: 80, wss: 443, ws: 80 };
const METADATA_NAMES: ReadonlySet<string> = new Set(['metadata', 'metadata.google.internal', 'metadata.goog']);
const INTERNAL_NAME_PATTERNS = ['localhost', '*.localhost', '*.local', '*.internal', '*.home.arpa'];

// Un '*.' inicial cubre cualquier profundidad de subdominio.
function compileHostPattern(raw: string): GlobMatcher {
  const pattern = raw.trim().toLowerCase();
  if (!/^[a-z0-9*?._:-]+$/.test(pattern)) {
    throw new PolicyError('invalid_policy', '$.network', `patrón de host inválido: "${raw}"`);
  }
  const normalized = pattern.startsWith('*.') ? `**.${pattern.slice(2)}` : pattern;
  return compileGlob(normalized, { separator: '.' });
}

function addressDenial(ip: IpAddress, allowPrivate: boolean): NetworkDenyCode | undefined {
  const kind = classifyIp(ip);
  if (kind === 'metadata') return 'metadata_address';
  if (kind !== 'public' && !allowPrivate) return 'private_address';
  return undefined;
}

export function createNetworkGuard(policy: NetworkPolicy = {}, resolver?: Resolver): NetworkGuard {
  const allowMatchers = (policy.allowHosts ?? []).map(compileHostPattern);
  const denyMatchers = (policy.denyHosts ?? []).map(compileHostPattern);
  const internalMatchers = INTERNAL_NAME_PATTERNS.map(compileHostPattern);
  const schemes = new Set((policy.schemes ?? ['https']).map((s) => s.toLowerCase()));
  const ports = policy.ports === undefined ? undefined : new Set(policy.ports);
  const allowPrivate = policy.allowPrivate === true;
  const resolve = resolver;
  const matchesAny = (matchers: readonly GlobMatcher[], host: string): boolean => matchers.some((m) => m(host));

  return {
    async check(url: string): Promise<NetworkVerdict> {
      const reject = (code: NetworkDenyCode, reason: string): NetworkVerdict => ({ allowed: false, code, reason, url });
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        return reject('invalid_url', 'la URL no es válida');
      }
      const scheme = parsed.protocol.slice(0, -1);
      if (!schemes.has(scheme)) return reject('scheme', `esquema no permitido: ${scheme}`);
      if (parsed.username !== '' || parsed.password !== '') {
        return reject('credentials', 'la URL no puede llevar credenciales en el userinfo');
      }
      const port = Number(parsed.port === '' ? (DEFAULT_PORTS[scheme] ?? 0) : parsed.port);
      if (ports !== undefined && !ports.has(port)) return reject('port', `puerto no permitido: ${port}`);
      const host = parsed.hostname.replace(/^\[(.*)\]$/, '$1').replace(/\.$/, '');
      if (host === '') return reject('invalid_host', 'host vacío');

      const literal = parseIp(host);
      if (literal !== null) {
        const denial = addressDenial(literal, allowPrivate);
        if (denial !== undefined) return reject(denial, `dirección bloqueada: ${host}`);
        const canonical = formatIp(literal);
        if (matchesAny(denyMatchers, canonical)) return reject('denied_host', `host denegado: ${canonical}`);
        if (allowMatchers.length > 0 && !matchesAny(allowMatchers, canonical)) {
          return reject('not_allowlisted', `host fuera de la allowlist: ${canonical}`);
        }
        return { allowed: true, url: parsed.href, host: canonical, addresses: [canonical], address: canonical };
      }

      if (METADATA_NAMES.has(host)) return reject('metadata_address', `nombre de metadata bloqueado: ${host}`);
      if (matchesAny(denyMatchers, host)) return reject('denied_host', `host denegado: ${host}`);
      if (!allowPrivate && matchesAny(internalMatchers, host)) {
        return reject('private_address', `nombre interno bloqueado: ${host}`);
      }
      if (allowMatchers.length > 0 && !matchesAny(allowMatchers, host)) {
        return reject('not_allowlisted', `host fuera de la allowlist: ${host}`);
      }
      if (resolve === undefined) return { allowed: true, url: parsed.href, host, addresses: [], address: undefined };

      let answers: string[];
      try {
        answers = await resolve(host);
      } catch (error) {
        return reject('resolution_failed', `no se pudo resolver ${host}: ${(error as Error).message}`);
      }
      if (answers.length === 0) return reject('resolution_failed', `sin direcciones para ${host}`);
      const canonical: string[] = [];
      for (const answer of answers) {
        const ip = parseIp(answer);
        if (ip === null) return reject('invalid_host', `respuesta DNS no válida para ${host}: ${answer}`);
        const denial = addressDenial(ip, allowPrivate);
        if (denial !== undefined) {
          return reject(denial, `${host} resuelve a una dirección bloqueada: ${formatIp(ip)}`);
        }
        canonical.push(formatIp(ip));
      }
      return { allowed: true, url: parsed.href, host, addresses: canonical, address: canonical[0] };
    },
    async checkRedirects(url, follow, maxRedirects = 10): Promise<NetworkVerdict> {
      let current = url;
      for (let hop = 0; hop <= maxRedirects; hop++) {
        const verdict = await this.check(current);
        if (!verdict.allowed) return verdict;
        const next = await follow(verdict.url);
        if (next === undefined) return verdict;
        current = new URL(next, verdict.url).href;
      }
      return { allowed: false, code: 'resolution_failed', reason: 'demasiadas redirecciones', url: current };
    },
  };
}
