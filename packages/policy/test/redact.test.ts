import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { findSecrets, maskFor, redactText, redactValue } from '../src/redact.ts';

const OPENAI = `sk-${'a1B2c3D4e5F6g7H8i9J0k1'}`;
const ANTHROPIC = 'sk-ant-api03-Zq9xYw8vUt7sRq6pOn5mLk4j';
const GITHUB = `ghp_${'x'.repeat(36)}`;
const SLACK = 'xoxb-1234567890-abcdefghijk';
const AWS = 'AKIAIOSFODNN7EXAMPLE';
const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVP-mB92K27uhbUJU1p1r';

describe('detección de tokens comunes', () => {
  const cases: Array<[string, string, string]> = [
    ['clave OpenAI', `key=${OPENAI}`, 'openai-key'],
    ['clave Anthropic con prefijo ant-', `usa ${ANTHROPIC} ya`, 'openai-key'],
    ['token de GitHub ghp_', `remote ${GITHUB}`, 'github-token'],
    ['PAT fino de GitHub', 'github_pat_11ABCDEFG0123456789_abcdefghijklmnopqrstu', 'github-token'],
    ['token de Slack xoxb-', `slack ${SLACK}`, 'slack-token'],
    ['clave de acceso AWS', `id ${AWS}`, 'aws-access-key'],
    ['JWT', `jwt ${JWT}`, 'jwt'],
    ['Bearer', 'Authorization: Bearer abc.def_ghi-123==', 'bearer-token'],
    ['asignación password=', 'password=hunter22xyz', 'secret-assignment'],
    ['asignación api_key:', 'api_key: "zzzz-yyyy-2222"', 'secret-assignment'],
  ];
  for (const [name, text, kind] of cases) {
    it(`detecta ${name}`, () => {
      const found = findSecrets(text);
      assert.ok(found.some((m) => m.kind === kind), `no detectó ${kind} en: ${text}`);
    });
  }

  it('las posiciones de la detección delimitan exactamente el secreto', () => {
    const [match] = findSecrets(`x ${OPENAI} y`);
    assert.ok(match);
    assert.equal(`x ${OPENAI} y`.slice(match.start, match.end), OPENAI);
  });

  it('en Bearer solo se marca el token, no la palabra Bearer', () => {
    const [match] = findSecrets('Bearer abcdef123456');
    assert.equal(match?.kind, 'bearer-token');
    assert.equal('Bearer abcdef123456'.slice(match.start, match.end), 'abcdef123456');
  });

  it('no marca texto normal ni identificadores parecidos', () => {
    const benign = [
      'max_tokens=4096 y task-list-1234567890',
      'el sk de la semana, ghp en minúsculas',
      'token: short',
      'secreto de estado sin valor',
      'eyJ solo y nada más',
    ];
    for (const text of benign) {
      assert.deepEqual(findSecrets(text), [], text);
      assert.equal(redactText(text), text);
    }
  });
});

describe('redactText', () => {
  it('enmascara con la etiqueta del tipo', () => {
    assert.equal(redactText(`key ${GITHUB}`), `key ${maskFor('github-token')}`);
    assert.equal(maskFor('jwt'), '[REDACTED:jwt]');
  });

  it('enmascara varios secretos y conserva el resto del texto', () => {
    const text = `a=${AWS} b=${SLACK} c=fin`;
    assert.equal(
      redactText(text),
      `a=${maskFor('aws-access-key')} b=${maskFor('slack-token')} c=fin`,
    );
  });

  it('Bearer conserva la palabra y enmascara el token', () => {
    assert.equal(redactText('Bearer abcdef123456'), `Bearer ${maskFor('bearer-token')}`);
  });

  it('un JWT dentro de un Bearer se enmascara una sola vez con el tipo más específico', () => {
    assert.equal(redactText(`Bearer ${JWT}`), `Bearer ${maskFor('jwt')}`);
  });

  it('asignación: se enmascara el valor y se conserva la clave', () => {
    assert.equal(redactText('password=hunter22xyz&next=1'), `password=${maskFor('secret-assignment')}&next=1`);
  });

  it('un texto sin secretos vuelve idéntico', () => {
    const text = 'nada que ver';
    assert.equal(redactText(text), text);
  });
});

describe('redactValue: objetos anidados', () => {
  it('redacta strings en profundidad sin mutar el original', () => {
    const original = { a: { b: [`token ${GITHUB}`, { c: `Bearer abcdef123456` }] }, n: 3 };
    const copy = JSON.parse(JSON.stringify(original)) as typeof original;
    const out = redactValue(original) as typeof original;
    assert.equal(out.a.b[0], `token ${maskFor('github-token')}`);
    assert.equal((out.a.b[1] as { c: string }).c, `Bearer ${maskFor('bearer-token')}`);
    assert.equal(out.n, 3);
    assert.deepEqual(original, copy);
  });

  it('enmascara claves sensibles aunque el valor no parezca un token', () => {
    const out = redactValue({
      password: 'corto',
      apiKey: 12345,
      Authorization: 'Basic xyz',
      nested: { client_secret: { any: 'thing' } },
      visible: 'hola',
      empty: null,
      missing: undefined,
    }) as Record<string, unknown>;
    assert.equal(out.password, maskFor('sensitive-key'));
    assert.equal(out.apiKey, maskFor('sensitive-key'));
    assert.equal(out.Authorization, maskFor('sensitive-key'));
    assert.equal((out.nested as Record<string, unknown>).client_secret, maskFor('sensitive-key'));
    assert.equal(out.visible, 'hola');
    assert.equal(out.empty, null);
    assert.ok('missing' in out);
  });

  it('valores primitivos y fechas pasan tal cual', () => {
    const when = new Date('2025-01-01T00:00:00Z');
    const out = redactValue({ when, flag: true, count: 0 }) as { when: Date; flag: boolean; count: number };
    assert.equal(out.when.getTime(), when.getTime());
    assert.notEqual(out.when, when);
    assert.equal(out.flag, true);
    assert.equal(out.count, 0);
    assert.equal(redactValue(42), 42);
    assert.equal(redactValue(null), null);
  });

  it('detecta referencias circulares sin colgarse', () => {
    const node: Record<string, unknown> = { label: `key ${OPENAI}` };
    node.self = node;
    const out = redactValue(node) as Record<string, unknown>;
    assert.equal(out.self, '[CIRCULAR]');
    assert.equal(out.label, `key ${maskFor('openai-key')}`);
  });

  it('una referencia repetida que no es circular se copia completa', () => {
    const shared = { v: 'x' };
    const out = redactValue({ a: shared, b: shared }) as { a: unknown; b: unknown };
    assert.deepEqual(out.a, { v: 'x' });
    assert.deepEqual(out.b, { v: 'x' });
  });

  it('trunca por profundidad máxima', () => {
    const deep = { l1: { l2: { l3: { secret: 'no' } } } };
    const out = redactValue(deep, { maxDepth: 2 }) as { l1: { l2: unknown } };
    assert.equal(out.l1.l2, '[TRUNCATED]');
  });

  it('serializa instancias de clases como sus propiedades enumerables', () => {
    class Holder {
      readonly token = `Bearer abcdef123456`;
      readonly plain = 'ok';
    }
    const out = redactValue(new Holder()) as Record<string, unknown>;
    assert.equal(out.token, maskFor('sensitive-key'));
    assert.equal(out.plain, 'ok');
  });

  it('arreglos de primer nivel', () => {
    assert.deepEqual(redactValue([`Bearer abcdef123456`, 'fin']), [`Bearer ${maskFor('bearer-token')}`, 'fin']);
  });
});
