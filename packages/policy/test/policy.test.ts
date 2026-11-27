import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, parseAction, parsePolicy, parsePolicyJson } from '../src/policy.ts';
import { PolicyError, type Action } from '../src/types.ts';

function action(overrides: Partial<Action> = {}): Action {
  return {
    kind: 'llm.call',
    name: 'gpt-4o',
    subject: { user: 'ana', agent: 'planner' },
    attributes: {},
    ...overrides,
  };
}

function doc(rules: unknown[], extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: 'pol', version: 1, rules, ...extra };
}

function assertPolicyError(fn: () => unknown, path?: string): void {
  assert.throws(fn, (error: unknown) => {
    assert.ok(error instanceof PolicyError, `se esperaba PolicyError, llegó ${String(error)}`);
    if (path !== undefined) assert.equal(error.path, path);
    return true;
  });
}

describe('parsePolicy: forma del documento', () => {
  it('acepta un documento mínimo con default deny', () => {
    const p = parsePolicy({ id: 'x', version: 1, rules: [] });
    assert.equal(p.id, 'x');
    assert.equal(p.defaultEffect, 'deny');
    assert.deepEqual(p.rules, []);
    assert.deepEqual(p.budgets, []);
  });

  it('permite cambiar el default y declarar presupuestos', () => {
    const p = parsePolicy(doc([], {
      default: 'require-approval',
      budgets: [{ id: 'b', scope: 'user', window: 'day', limit: { usd: 5 } }],
    }));
    assert.equal(p.defaultEffect, 'require-approval');
    assert.equal(p.budgets.length, 1);
  });

  it('rechaza versiones distintas de 1', () => {
    assertPolicyError(() => parsePolicy({ id: 'x', version: 2, rules: [] }), '$.version');
  });

  it('rechaza propiedades desconocidas en la raíz y en las reglas', () => {
    assertPolicyError(() => parsePolicy({ id: 'x', version: 1, rules: [], extra: true }), '$.extra');
    assertPolicyError(
      () => parsePolicy(doc([{ id: 'r', effect: 'allow', colour: 'red' }])),
      '$.rules[0].colour',
    );
  });

  it('exige id y efecto válidos', () => {
    assertPolicyError(() => parsePolicy({ version: 1, rules: [] }), '$.id');
    assertPolicyError(() => parsePolicy(doc([{ id: 'r', effect: 'maybe' }])), '$.rules[0].effect');
    assertPolicyError(() => parsePolicy(doc([{ id: '', effect: 'allow' }])), '$.rules[0].id');
    assertPolicyError(() => parsePolicy(doc([], { default: 'warn' })), '$.default');
  });

  it('rechaza ids de regla duplicados', () => {
    assertPolicyError(
      () => parsePolicy(doc([{ id: 'r', effect: 'allow' }, { id: 'r', effect: 'deny' }])),
      '$.rules[1].id',
    );
  });

  it('rechaza prioridades no enteras', () => {
    assertPolicyError(
      () => parsePolicy(doc([{ id: 'r', effect: 'allow', priority: 1.5 }])),
      '$.rules[0].priority',
    );
  });

  it('rechaza kinds, matchers y condiciones mal formados', () => {
    assertPolicyError(
      () => parsePolicy(doc([{ id: 'r', effect: 'allow', when: { kind: 'shell.run' } }])),
      '$.rules[0].when.kind',
    );
    assertPolicyError(
      () => parsePolicy(doc([{ id: 'r', effect: 'allow', when: { kind: [] } }])),
      '$.rules[0].when.kind',
    );
    assertPolicyError(
      () => parsePolicy(doc([{ id: 'r', effect: 'allow', when: { subject: { team: 'x' } } }])),
      '$.rules[0].when.subject.team',
    );
    assertPolicyError(
      () => parsePolicy(doc([{ id: 'r', effect: 'allow', when: { conditions: [{ path: 'estimate.usd', op: '>', value: 1 }] } }])),
      '$.rules[0].when.conditions[0].op',
    );
    assertPolicyError(
      () => parsePolicy(doc([{ id: 'r', effect: 'allow', when: { conditions: [{ path: 'secrets.x', op: 'gt', value: 1 }] } }])),
      '$.rules[0].when.conditions[0].path',
    );
    assertPolicyError(
      () => parsePolicy(doc([{ id: 'r', effect: 'allow', when: { conditions: [{ path: 'estimate.minutes', op: 'gt', value: 1 }] } }])),
      '$.rules[0].when.conditions[0].path',
    );
    assertPolicyError(
      () => parsePolicy(doc([{ id: 'r', effect: 'allow', when: { conditions: [{ path: 'attributes.', op: 'gt', value: 1 }] } }])),
      '$.rules[0].when.conditions[0].path',
    );
  });

  it('rechaza unknown keys dentro de when y de las condiciones', () => {
    assertPolicyError(
      () => parsePolicy(doc([{ id: 'r', effect: 'allow', when: { kinds: ['llm.call'] } }])),
      '$.rules[0].when.kinds',
    );
    assertPolicyError(
      () => parsePolicy(doc([{ id: 'r', effect: 'allow', when: { conditions: [{ path: 'estimate.usd', op: 'gt', value: 1, unit: 'x' }] } }])),
      '$.rules[0].when.conditions[0].unit',
    );
  });

  it('valida los presupuestos con su ruta', () => {
    assertPolicyError(
      () => parsePolicy(doc([], { budgets: [{ id: 'b', scope: 'planet', window: 'day', limit: { usd: 1 } }] })),
      '$.budgets[0].scope',
    );
  });

  it('valida que el documento sea un objeto y las reglas un arreglo', () => {
    assertPolicyError(() => parsePolicy([]), '$');
    assertPolicyError(() => parsePolicy({ id: 'x', version: 1, rules: {} }), '$.rules');
  });
});

describe('parsePolicy: matchers', () => {
  it('compila un matcher de atributo de cada forma', () => {
    const p = parsePolicy(doc([{
      id: 'r',
      effect: 'allow',
      when: {
        attributes: {
          provider: 'openai',
          env: { glob: 'prod*' },
          region: { oneOf: ['eu', 'us'] },
          tenant: { exists: true },
          retries: 0,
        },
      },
    }]));
    assert.equal(p.rules.length, 1);
  });

  it('rechaza matchers de atributo ambiguos o desconocidos', () => {
    assertPolicyError(
      () => parsePolicy(doc([{ id: 'r', effect: 'allow', when: { attributes: { env: { glob: 'x', exists: true } } } }])),
      '$.rules[0].when.attributes.env',
    );
    assertPolicyError(
      () => parsePolicy(doc([{ id: 'r', effect: 'allow', when: { attributes: { env: { regex: 'x' } } } }])),
      '$.rules[0].when.attributes.env',
    );
    assertPolicyError(
      () => parsePolicy(doc([{ id: 'r', effect: 'allow', when: { attributes: { env: { oneOf: [] } } } }])),
      '$.rules[0].when.attributes.env.oneOf',
    );
    assertPolicyError(
      () => parsePolicy(doc([{ id: 'r', effect: 'allow', when: { attributes: { env: { exists: 'yes' } } } }])),
      '$.rules[0].when.attributes.env.exists',
    );
  });
});

describe('evaluate: precedencia y explicación', () => {
  it('sin reglas aplica el default deny y lo explica', () => {
    const d = evaluate(parsePolicy(doc([])), action());
    assert.equal(d.outcome, 'deny');
    assert.equal(d.rule, null);
    assert.deepEqual(d.matched, []);
    assert.match(d.explanation, /Ninguna regla .* coincide .*default "deny"/);
  });

  it('el default puede ser allow', () => {
    const d = evaluate(parsePolicy(doc([], { default: 'allow' })), action());
    assert.equal(d.outcome, 'allow');
    assert.equal(d.rule, null);
  });

  it('una regla allow que coincide permite la acción', () => {
    const d = evaluate(parsePolicy(doc([{ id: 'ok', effect: 'allow', when: { kind: 'llm.call' } }])), action());
    assert.equal(d.outcome, 'allow');
    assert.equal(d.rule?.id, 'ok');
    assert.match(d.explanation, /Permitido por la regla "ok"/);
  });

  it('deny gana aunque tenga menor prioridad que un allow', () => {
    const p = parsePolicy(doc([
      { id: 'allow-all', effect: 'allow', priority: 1000 },
      { id: 'deny-gpt', effect: 'deny', priority: 1, when: { name: 'gpt-*' } },
    ]));
    const d = evaluate(p, action());
    assert.equal(d.outcome, 'deny');
    assert.equal(d.rule?.id, 'deny-gpt');
    assert.match(d.explanation, /También coincidieron "allow-all" \(allow\)/);
  });

  it('require-approval gana sobre allow y deny gana sobre require-approval', () => {
    const p = parsePolicy(doc([
      { id: 'allow', effect: 'allow', priority: 9 },
      { id: 'approve', effect: 'require-approval', priority: 1 },
    ]));
    assert.equal(evaluate(p, action()).outcome, 'require-approval');

    const q = parsePolicy(doc([
      { id: 'approve', effect: 'require-approval', priority: 9 },
      { id: 'deny', effect: 'deny', priority: 0 },
    ]));
    assert.equal(evaluate(q, action()).outcome, 'deny');
  });

  it('dentro del mismo efecto gana la de mayor prioridad, y en empate la primera del documento', () => {
    const p = parsePolicy(doc([
      { id: 'low', effect: 'allow', priority: 1 },
      { id: 'high', effect: 'allow', priority: 10 },
      { id: 'tie-first', effect: 'allow', priority: 5 },
      { id: 'tie-second', effect: 'allow', priority: 5 },
    ]));
    const d = evaluate(p, action());
    assert.equal(d.rule?.id, 'high');
    assert.deepEqual(d.matched.map((m) => m.id), ['high', 'tie-first', 'tie-second', 'low']);
  });

  it('la prioridad por omisión es 0', () => {
    const p = parsePolicy(doc([{ id: 'a', effect: 'allow' }, { id: 'b', effect: 'allow', priority: 0 }]));
    assert.equal(evaluate(p, action()).rule?.id, 'a');
  });

  it('incluye la descripción de la regla en la explicación', () => {
    const p = parsePolicy(doc([{ id: 'no-prod', effect: 'deny', description: 'no se usa modelo caro en dev' }]));
    const d = evaluate(p, action());
    assert.match(d.explanation, /Motivo: no se usa modelo caro en dev\./);
  });

  it('no muta la política ni la acción al evaluar', () => {
    const p = parsePolicy(doc([{ id: 'r', effect: 'allow', when: { name: 'gpt-*' } }]));
    const before = JSON.stringify(p.rules.map((r) => r.id));
    const a = action();
    const first = evaluate(p, a);
    const second = evaluate(p, a);
    assert.deepEqual(first, second);
    assert.equal(JSON.stringify(p.rules.map((r) => r.id)), before);
    assert.equal(a.name, 'gpt-4o');
  });
});

describe('evaluate: matchers por nombre, sujeto, atributos y condiciones', () => {
  it('kind acepta un valor o una lista', () => {
    const single = parsePolicy(doc([{ id: 'r', effect: 'allow', when: { kind: 'net.fetch' } }]));
    assert.equal(evaluate(single, action({ kind: 'net.fetch', name: 'https://a.b' })).outcome, 'allow');
    assert.equal(evaluate(single, action()).outcome, 'deny');

    const list = parsePolicy(doc([{ id: 'r', effect: 'allow', when: { kind: ['file.write', 'machine.exec'] } }]));
    assert.equal(evaluate(list, action({ kind: 'machine.exec', name: 'ls' })).outcome, 'allow');
    assert.equal(evaluate(list, action({ kind: 'tool.invoke', name: 'ls' })).outcome, 'deny');
  });

  it('name acepta glob o lista de globs', () => {
    const p = parsePolicy(doc([{ id: 'r', effect: 'allow', when: { name: ['gpt-*', 'claude-?-opus'] } }]));
    assert.equal(evaluate(p, action({ name: 'gpt-5-mini' })).outcome, 'allow');
    assert.equal(evaluate(p, action({ name: 'claude-3-opus' })).outcome, 'allow');
    assert.equal(evaluate(p, action({ name: 'llama' })).outcome, 'deny');
  });

  it('subject compara cada clave con glob y exige que exista', () => {
    const p = parsePolicy(doc([{ id: 'r', effect: 'allow', when: { subject: { user: 'ana*', agent: 'plan*' } } }]));
    assert.equal(evaluate(p, action()).outcome, 'allow');
    assert.equal(evaluate(p, action({ subject: { user: 'ana', agent: 'exec' } })).outcome, 'deny');
    assert.equal(evaluate(p, action({ subject: { agent: 'planner' } })).outcome, 'deny');
  });

  it('attributes: literal, glob, oneOf y exists', () => {
    const p = parsePolicy(doc([{
      id: 'r',
      effect: 'allow',
      when: {
        attributes: {
          provider: 'openai',
          env: { glob: 'prod*' },
          region: { oneOf: ['eu', 'us'] },
          tenant: { exists: true },
          retries: 0,
          cached: { exists: false },
        },
      },
    }]));
    const ok = action({
      attributes: { provider: 'openai', env: 'prod-eu', region: 'eu', tenant: 'acme', retries: 0 },
    });
    assert.equal(evaluate(p, ok).outcome, 'allow');
    assert.equal(evaluate(p, action({ attributes: { ...ok.attributes, provider: 'ollama' } })).outcome, 'deny');
    assert.equal(evaluate(p, action({ attributes: { ...ok.attributes, env: 'dev' } })).outcome, 'deny');
    assert.equal(evaluate(p, action({ attributes: { ...ok.attributes, region: 'ap' } })).outcome, 'deny');
    assert.equal(evaluate(p, action({ attributes: { ...ok.attributes, tenant: undefined as unknown as string } })).outcome, 'deny');
    assert.equal(evaluate(p, action({ attributes: { ...ok.attributes, cached: true } })).outcome, 'deny');
    assert.equal(evaluate(p, action({ attributes: { ...ok.attributes, retries: 1 } })).outcome, 'deny');
  });

  it('condiciones numéricas sobre estimate y atributos', () => {
    const p = parsePolicy(doc([{
      id: 'caro',
      effect: 'require-approval',
      when: { conditions: [{ path: 'estimate.usd', op: 'gt', value: 1 }] },
    }, {
      id: 'lote',
      effect: 'deny',
      when: { conditions: [{ path: 'attributes.batch', op: 'gte', value: 100 }] },
    }]));
    assert.equal(evaluate(p, action({ estimate: { usd: 2 } })).outcome, 'require-approval');
    assert.equal(evaluate(p, action({ estimate: { usd: 1 } })).outcome, 'deny');
    assert.equal(evaluate(p, action({ estimate: { usd: 0.5 } })).outcome, 'deny');
    assert.equal(evaluate(p, action({ attributes: { batch: 150 }, estimate: { usd: 9 } })).outcome, 'deny');
    assert.equal(evaluate(p, action({ attributes: { batch: 'x' } })).outcome, 'deny');
  });

  it('una condición sin dato no coincide (estimate ausente)', () => {
    const p = parsePolicy(doc([{ id: 'r', effect: 'allow', when: { conditions: [{ path: 'estimate.tokens', op: 'lt', value: 10 }] } }]));
    assert.equal(evaluate(p, action()).outcome, 'deny');
    assert.equal(evaluate(p, action({ estimate: { tokens: 3 } })).outcome, 'allow');
  });

  it('cubre todos los operadores numéricos', () => {
    const at = (op: string, value: number): string => {
      const p = parsePolicy(doc([{ id: 'r', effect: 'allow', when: { conditions: [{ path: 'estimate.calls', op, value }] } }]));
      return evaluate(p, action({ estimate: { calls: 5 } })).outcome;
    };
    assert.equal(at('gt', 4), 'allow');
    assert.equal(at('gt', 5), 'deny');
    assert.equal(at('gte', 5), 'allow');
    assert.equal(at('lt', 6), 'allow');
    assert.equal(at('lt', 5), 'deny');
    assert.equal(at('lte', 5), 'allow');
    assert.equal(at('eq', 5), 'allow');
    assert.equal(at('ne', 5), 'deny');
    assert.equal(at('ne', 4), 'allow');
  });

  it('todos los matchers de un when deben cumplirse (AND)', () => {
    const p = parsePolicy(doc([{
      id: 'r',
      effect: 'allow',
      when: { kind: 'llm.call', name: 'gpt-*', subject: { user: 'ana' }, conditions: [{ path: 'estimate.usd', op: 'lte', value: 1 }] },
    }]));
    assert.equal(evaluate(p, action({ estimate: { usd: 0.2 } })).outcome, 'allow');
    assert.equal(evaluate(p, action({ estimate: { usd: 0.2 }, kind: 'tool.invoke' })).outcome, 'deny');
    assert.equal(evaluate(p, action({ estimate: { usd: 3 } })).outcome, 'deny');
  });

  it('una regla sin when coincide con todo', () => {
    const p = parsePolicy(doc([{ id: 'todo', effect: 'allow' }]));
    assert.equal(evaluate(p, action({ kind: 'payment.spend', name: 'x' })).outcome, 'allow');
  });
});

describe('parseAction y parsePolicyJson', () => {
  it('normaliza una acción válida', () => {
    const a = parseAction({ kind: 'file.write', name: '/tmp/x', subject: { agent: 'a' }, attributes: { size: 10, dry: false } });
    assert.deepEqual(a, {
      kind: 'file.write',
      name: '/tmp/x',
      subject: { agent: 'a' },
      attributes: { size: 10, dry: false },
      estimate: undefined,
    });
  });

  it('valida el estimate y lo deja opcional', () => {
    const a = parseAction({ kind: 'llm.call', name: 'm', estimate: { tokens: 100, usd: 0.01 } });
    assert.deepEqual(a.estimate, { tokens: 100, usd: 0.01 });
    assertPolicyError(() => parseAction({ kind: 'llm.call', name: 'm', estimate: { usd: -1 } }), '$.estimate.usd');
    assertPolicyError(() => parseAction({ kind: 'llm.call', name: 'm', estimate: { seconds: 1 } }), '$.estimate.seconds');
  });

  it('rechaza kinds desconocidos, nombres vacíos y atributos no primitivos', () => {
    assertPolicyError(() => parseAction({ kind: 'shell.run', name: 'x' }), '$.kind');
    assertPolicyError(() => parseAction({ kind: 'llm.call', name: '  ' }), '$.name');
    assertPolicyError(() => parseAction({ kind: 'llm.call', name: 'x', attributes: { nested: { a: 1 } } }), '$.attributes.nested');
    assertPolicyError(() => parseAction({ kind: 'llm.call', name: 'x', subject: { team: 'a' } }), '$.subject.team');
    assertPolicyError(() => parseAction({ kind: 'llm.call', name: 'x', extra: 1 }), '$.extra');
    assertPolicyError(() => parseAction(null), '$');
  });

  it('parsePolicyJson parsea texto y reporta JSON inválido en la raíz', () => {
    const p = parsePolicyJson(JSON.stringify({ id: 'j', version: 1, rules: [{ id: 'r', effect: 'allow' }] }));
    assert.equal(p.id, 'j');
    assertPolicyError(() => parsePolicyJson('{ nope'), '$');
  });
});
