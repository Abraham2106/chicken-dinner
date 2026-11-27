import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyIp,
  createNetworkGuard,
  formatIp,
  ipInCidr,
  parseCidr,
  parseIPv4,
  parseIPv6,
  parseIp,
  type NetworkVerdict,
} from '../src/network.ts';
import { PolicyError } from '../src/types.ts';
import { createScriptedResolver } from '../src/testing.ts';

function allowed(v: NetworkVerdict): asserts v is Extract<NetworkVerdict, { allowed: true }> {
  assert.equal(v.allowed, true, JSON.stringify(v));
}

function denied(v: NetworkVerdict, code: string): void {
  if (v.allowed) assert.fail(`se esperaba bloqueo ${code}`);
  assert.equal(v.code, code, v.reason);
}

describe('IPv4', () => {
  it('parsea cuatro octetos decimales', () => {
    assert.deepEqual(parseIPv4('192.168.0.1'), [192, 168, 0, 1]);
    assert.deepEqual(parseIPv4('0.0.0.0'), [0, 0, 0, 0]);
    assert.deepEqual(parseIPv4('255.255.255.255'), [255, 255, 255, 255]);
  });

  it('rechaza formas inválidas, octetos fuera de rango y ceros a la izquierda', () => {
    for (const bad of ['1.2.3', '1.2.3.4.5', '256.1.1.1', '1.2.3.-1', '01.2.3.4', '1.2.3.4a', '', '...', '1..2.3']) {
      assert.equal(parseIPv4(bad), null, bad);
    }
  });
});

describe('IPv6', () => {
  it('parsea la forma completa y la comprimida', () => {
    assert.deepEqual(parseIPv6('0:0:0:0:0:0:0:1'), parseIPv6('::1'));
    assert.equal(parseIPv6('::1')?.length, 16);
    assert.equal(parseIPv6('::')?.every((b) => b === 0), true);
    assert.deepEqual(parseIPv6('2001:db8::1')?.slice(0, 4), [0x20, 0x01, 0x0d, 0xb8]);
    assert.equal(parseIPv6('1:2:3:4:5:6:7:8')?.[15], 8);
  });

  it('acepta sufijo IPv4 embebido', () => {
    const bytes = parseIPv6('::ffff:1.2.3.4');
    assert.deepEqual(bytes?.slice(12), [1, 2, 3, 4]);
    assert.equal(bytes?.[10], 0xff);
  });

  it('rechaza dobles "::" repetidos, grupos largos o cuenta incorrecta', () => {
    for (const bad of ['1::2::3', '1:2:3:4:5:6:7', '1:2:3:4:5:6:7:8:9', '12345::', ':::', '1:::2', 'g::1', '1:2:3:4:5:6:7::8', 'zz']) {
      assert.equal(parseIPv6(bad), null, bad);
    }
  });

  it('parseIp decide familia por la presencia de ":"', () => {
    assert.equal(parseIp('10.0.0.1')?.family, 4);
    assert.equal(parseIp('::1')?.family, 6);
    assert.equal(parseIp('no-ip'), null);
  });
});

describe('formatIp', () => {
  it('forma canónica: comprime la racha más larga de ceros, minúsculas', () => {
    assert.equal(formatIp(parseIp('2001:0:0:1:0:0:0:1')!), '2001:0:0:1::1');
    assert.equal(formatIp(parseIp('2001:DB8:0:0:0:0:0:1')!), '2001:db8::1');
    assert.equal(formatIp(parseIp('::')!), '::');
    assert.equal(formatIp(parseIp('1:0:0:2:3:4:5:6')!), '1::2:3:4:5:6');
  });

  it('no comprime una sola cifra de cero', () => {
    assert.equal(formatIp(parseIp('2001:db8:0:1:1:1:1:1')!), '2001:db8:0:1:1:1:1:1');
  });

  it('IPv4 en decimal', () => {
    assert.equal(formatIp(parseIp('10.0.0.7')!), '10.0.0.7');
  });
});

describe('CIDR', () => {
  it('parsea prefijos y valida el rango', () => {
    assert.equal(parseCidr('10.0.0.0/8')?.prefix, 8);
    assert.equal(parseCidr('10.1.2.3')?.prefix, 32);
    assert.equal(parseCidr('fc00::/7')?.prefix, 7);
    assert.equal(parseCidr('10.0.0.0/33'), null);
    assert.equal(parseCidr('::1/129'), null);
    assert.equal(parseCidr('10.0.0.0/x'), null);
    assert.equal(parseCidr('nope/8'), null);
  });

  it('ipInCidr incluye los límites y respeta el prefijo no múltiplo de 8', () => {
    const net = parseCidr('172.16.0.0/12')!;
    assert.equal(ipInCidr(parseIp('172.16.0.0')!, net), true);
    assert.equal(ipInCidr(parseIp('172.31.255.255')!, net), true);
    assert.equal(ipInCidr(parseIp('172.32.0.0')!, net), false);
    assert.equal(ipInCidr(parseIp('172.15.255.255')!, net), false);
  });

  it('prefijo 0 contiene todo de su familia, y las familias no se mezclan', () => {
    assert.equal(ipInCidr(parseIp('8.8.8.8')!, parseCidr('0.0.0.0/0')!), true);
    assert.equal(ipInCidr(parseIp('2001:db8::1')!, parseCidr('0.0.0.0/0')!), false);
    assert.equal(ipInCidr(parseIp('fd12::1')!, parseCidr('fc00::/7')!), true);
    assert.equal(ipInCidr(parseIp('fe12::1')!, parseCidr('fc00::/7')!), false);
  });
});

describe('clasificación de direcciones', () => {
  const cases: Array<[string, string]> = [
    ['127.0.0.1', 'loopback'],
    ['10.0.0.1', 'private'],
    ['172.20.1.1', 'private'],
    ['192.168.1.1', 'private'],
    ['100.64.0.1', 'shared'],
    ['169.254.169.254', 'metadata'],
    ['169.254.1.1', 'link-local'],
    ['0.0.0.0', 'unspecified'],
    ['224.0.0.1', 'multicast'],
    ['240.0.0.1', 'reserved'],
    ['255.255.255.255', 'reserved'],
    ['192.0.2.10', 'documentation'],
    ['198.18.0.5', 'reserved'],
    ['8.8.8.8', 'public'],
    ['::1', 'loopback'],
    ['::', 'unspecified'],
    ['fe80::1', 'link-local'],
    ['fc00::1', 'private'],
    ['fd00:ec2::254', 'metadata'],
    ['ff02::1', 'multicast'],
    ['2001:db8::1', 'documentation'],
    ['2606:4700::1111', 'public'],
    ['4000::1', 'reserved'],
    ['::ffff:169.254.169.254', 'metadata'],
    ['::ffff:8.8.8.8', 'public'],
    ['::ffff:10.1.1.1', 'private'],
    ['64:ff9b::a9fe:a9fe', 'metadata'],
    ['::10.0.0.1', 'private'],
  ];
  for (const [text, kind] of cases) {
    it(`${text} es ${kind}`, () => {
      assert.equal(classifyIp(parseIp(text)!), kind);
    });
  }
});

describe('createNetworkGuard: URL, esquema, credenciales y puerto', () => {
  const guard = createNetworkGuard();

  it('URL inválida', async () => {
    denied(await guard.check('no es una url'), 'invalid_url');
  });

  it('por omisión solo https', async () => {
    denied(await guard.check('http://example.com/'), 'scheme');
    denied(await guard.check('ftp://example.com/'), 'scheme');
    const http = createNetworkGuard({ schemes: ['http', 'https'] });
    allowed(await http.check('http://example.com/'));
  });

  it('bloquea credenciales en la URL', async () => {
    denied(await guard.check('https://user:secret@example.com/'), 'credentials');
    denied(await guard.check('https://user@example.com/'), 'credentials');
  });

  it('valida el puerto contra la lista configurada', async () => {
    const strict = createNetworkGuard({ ports: [443] });
    denied(await strict.check('https://example.com:8443/'), 'port');
    allowed(await strict.check('https://example.com/'));
    allowed(await createNetworkGuard({ ports: [8443] }).check('https://example.com:8443/'));
  });

  it('acepta un host público normal y devuelve su forma normalizada', async () => {
    const v = await guard.check('https://Example.COM./ruta?x=1');
    allowed(v);
    assert.equal(v.host, 'example.com');
    assert.equal(v.url, 'https://example.com./ruta?x=1');
  });
});

describe('createNetworkGuard: direcciones y nombres internos', () => {
  const guard = createNetworkGuard();

  it('bloquea metadata de nube por IP literal y por nombre, siempre', async () => {
    denied(await guard.check('https://169.254.169.254/latest/meta-data/'), 'metadata_address');
    denied(await guard.check('https://[fd00:ec2::254]/latest'), 'metadata_address');
    denied(await guard.check('https://metadata.google.internal/computeMetadata/v1/'), 'metadata_address');
    const permissive = createNetworkGuard({ allowPrivate: true });
    denied(await permissive.check('https://169.254.169.254/'), 'metadata_address');
    denied(await permissive.check('https://metadata.google.internal/'), 'metadata_address');
  });

  it('bloquea loopback, redes privadas y link-local', async () => {
    denied(await guard.check('https://127.0.0.1:8080/'), 'private_address');
    denied(await guard.check('https://10.0.0.5/'), 'private_address');
    denied(await guard.check('https://192.168.1.10/'), 'private_address');
    denied(await guard.check('https://169.254.10.10/'), 'private_address');
    denied(await guard.check('https://[::1]/'), 'private_address');
    denied(await guard.check('https://[fd12:3456::1]/'), 'private_address');
    denied(await guard.check('https://[2001:db8::1]/'), 'private_address');
  });

  it('no deja pasar formas alternativas de IPv4 que el parser de URL normaliza a loopback', async () => {
    denied(await guard.check('https://0x7f.0.0.1/'), 'private_address');
    denied(await guard.check('https://2130706433/'), 'private_address');
    denied(await guard.check('https://0177.0.0.1/'), 'private_address');
  });

  it('nombres internos: localhost y sufijos .local, .internal', async () => {
    denied(await guard.check('https://localhost/'), 'private_address');
    denied(await guard.check('https://api.localhost/'), 'private_address');
    denied(await guard.check('https://printer.local/'), 'private_address');
    denied(await guard.check('https://db.internal/'), 'private_address');
    denied(await guard.check('https://metadata/'), 'metadata_address');
  });

  it('allowPrivate permite privadas, pero no metadata', async () => {
    const lan = createNetworkGuard({ allowPrivate: true });
    allowed(await lan.check('https://10.0.0.5/'));
    allowed(await lan.check('https://localhost/'));
    allowed(await lan.check('https://[::1]/'));
  });

  it('una IP pública literal pasa', async () => {
    allowed(await guard.check('https://8.8.8.8/'));
    allowed(await guard.check('https://[2606:4700::1111]/'));
  });
});

describe('createNetworkGuard: allowlist y denylist con comodines', () => {
  it('denylist: *.evil.com cubre subdominios de cualquier profundidad pero no el apex', async () => {
    const g = createNetworkGuard({ denyHosts: ['*.evil.com'] });
    denied(await g.check('https://a.evil.com/'), 'denied_host');
    denied(await g.check('https://a.b.evil.com/'), 'denied_host');
    allowed(await g.check('https://evil.com/'));
    allowed(await g.check('https://evilcom.org/'));
  });

  it('denylist de nombre exacto y de patrón con ?', async () => {
    const g = createNetworkGuard({ denyHosts: ['bad.example.org', 'cdn?.ads.net'] });
    denied(await g.check('https://bad.example.org/'), 'denied_host');
    denied(await g.check('https://cdn1.ads.net/'), 'denied_host');
    allowed(await g.check('https://cdn12.ads.net/'));
  });

  it('allowlist vacía permite cualquier host público; con lista, solo los listados', async () => {
    const open = createNetworkGuard();
    allowed(await open.check('https://cualquiera.com/'));
    const closed = createNetworkGuard({ allowHosts: ['api.github.com', '*.openai.com'] });
    allowed(await closed.check('https://api.github.com/repos'));
    allowed(await closed.check('https://api.openai.com/v1/models'));
    allowed(await closed.check('https://a.b.openai.com/'));
    denied(await closed.check('https://openai.com/'), 'not_allowlisted');
    denied(await closed.check('https://evil.com/'), 'not_allowlisted');
  });

  it('la denylist gana sobre la allowlist', async () => {
    const g = createNetworkGuard({ allowHosts: ['*.example.com'], denyHosts: ['admin.example.com'] });
    denied(await g.check('https://admin.example.com/'), 'denied_host');
    allowed(await g.check('https://www.example.com/'));
  });

  it('la allowlist también se aplica a IP literales', async () => {
    const g = createNetworkGuard({ allowHosts: ['8.8.8.8'] });
    allowed(await g.check('https://8.8.8.8/'));
    denied(await g.check('https://1.1.1.1/'), 'not_allowlisted');
  });

  it('rechaza patrones de host mal formados al crear la guardia', () => {
    assert.throws(() => createNetworkGuard({ allowHosts: ['https://x.com'] }), PolicyError);
    assert.throws(() => createNetworkGuard({ denyHosts: ['a/b'] }), PolicyError);
    assert.throws(() => createNetworkGuard({ allowHosts: [' '] }), PolicyError);
  });
});

describe('createNetworkGuard: resolución DNS inyectable', () => {
  const dns = createScriptedResolver({
    'files.example.com': ['93.184.216.34'],
    'rebind.example.com': ['10.0.0.1'],
    'mixed.example.com': ['93.184.216.34', '127.0.0.1'],
    'meta.example.com': ['169.254.169.254'],
    'v6.example.com': ['2606:4700::1111'],
    'garbage.example.com': ['not-an-ip'],
    'empty.example.com': [],
  });
  const guard = createNetworkGuard({}, dns);

  it('permite cuando todas las direcciones resueltas son públicas', async () => {
    const v = await guard.check('https://files.example.com/a');
    allowed(v);
    assert.deepEqual(v.addresses, ['93.184.216.34']);
    allowed(await guard.check('https://v6.example.com/'));
  });

  it('bloquea DNS rebinding: un nombre público que resuelve a privada', async () => {
    denied(await guard.check('https://rebind.example.com/'), 'private_address');
    denied(await guard.check('https://mixed.example.com/'), 'private_address');
    denied(await guard.check('https://meta.example.com/'), 'metadata_address');
  });

  it('falla cerrado ante resolución fallida, vacía o inválida', async () => {
    denied(await guard.check('https://nope.example.com/'), 'resolution_failed');
    denied(await guard.check('https://empty.example.com/'), 'resolution_failed');
    denied(await guard.check('https://garbage.example.com/'), 'invalid_host');
  });

  it('sin resolver no consulta DNS y devuelve addresses vacías', async () => {
    const v = await createNetworkGuard().check('https://files.example.com/');
    allowed(v);
    assert.deepEqual(v.addresses, []);
  });

  it('una IP literal no se resuelve aunque haya resolver', async () => {
    const v = await guard.check('https://93.184.216.34/');
    allowed(v);
    assert.deepEqual(v.addresses, ['93.184.216.34']);
  });
});
