# @chicken-dinner/decisions

Biblioteca pura de patrones de decisión TypeSafe/Jev sobre un puerto `Decider` inyectable: una sola interfaz (`evaluate`) que el código llama y cuyos juicios el código interpreta. Cero dependencias de runtime; solo Node 24 y su type stripping nativo (`node:*`, `fetch`). **Jev juzga, el código decide.**

El modelo entrega probabilidades; los umbrales, pesos, tablas y rutas son código. Una ausencia nunca se convierte en "no" ni en lista vacía.

## Uso rápido

### Pantalla Noul con un fake

```ts
import { screenWithNoul, formatDecision } from '@chicken-dinner/decisions';
import { fakeDecider, noulResult, answersFrom } from '@chicken-dinner/decisions/testing';

const decider = fakeDecider(() =>
  answersFrom({
    a: noulResult('a', 0.91),
    b: noulResult('b', 0.12),
    c: noulResult('c', 0.45),
  }),
);

const decision = await screenWithNoul({
  decider,
  state: { usuario: 'ana' },
  items: [
    { id: 'a', value: { texto: 'hola' }, question: { kind: 'noul', instructions: '¿Es spam?' } },
    { id: 'b', value: { texto: 'oferta' }, question: { kind: 'noul', instructions: '¿Es spam?' } },
    { id: 'c', value: { texto: 'duda' }, question: { kind: 'noul', instructions: '¿Es spam?' } },
  ],
  expensive: async (item, trace) => {
    trace.code('paso caro', item.texto);
    return { analizado: item.texto };
  },
  risk: 'high',
});

console.log(formatDecision(decision));
```

Con `risk: 'high'` los umbrales son `yes: 0.85` / `no: 0.15`: `a` se procesa, `b` se archiva y `c` va a revisión humana. La traza tiene las tres partes: entradas `code`, `judgment` (con la probabilidad de cada noul) y `human`. `renderTrace(decision.trace)` imprime solo el cuerpo, sin la línea de `exit`.

### Decider real con transporte inyectado

```ts
import { createDecisionsDecider, type HttpTransport } from '@chicken-dinner/decisions';

const transport: HttpTransport = async (req) => {
  const res = await fetch(req.url, { method: req.method, headers: req.headers, body: req.body });
  return { status: res.status, body: await res.text() };
};

const decider = createDecisionsDecider({
  auth: { kind: 'gateway', provider: 'openrouter', connectionId: process.env.SPRITES_CONNECTION_ID! },
  transport,
});
```

Sin `transport` se usa `fetchTransport()`. En modo gateway no se envía `Authorization`: la credencial no sale de Sprites.

### Compañera, gate y modo sombra

```ts
import { companionNoul, gateDecision, shadowScreen, renderTrace } from '@chicken-dinner/decisions';
import { fakeDecider, answersFrom, noulResult, choiceResult } from '@chicken-dinner/decisions/testing';

const decider = fakeDecider(() =>
  answersFrom({
    product: choiceResult('product', 'soporte', 0.93, { soporte: 0.93, ventas: 0.04, otro: 0.03 }),
    about_any: noulResult('about_any', 0.62),
    firmado: noulResult('firmado', 0.97),
    permitido: noulResult('permitido', 0.95),
  }),
);

const routed = await companionNoul({
  decider,
  state: { mensaje: 'no funciona el login' },
  choice: {
    kind: 'choice',
    instructions: '¿A qué equipo corresponde?',
    criteria: { soporte: 'Incidencias', ventas: 'Comercial', otro: 'Otro' },
  },
  noul: { kind: 'noul', instructions: '¿Es sobre algún producto?' },
});
// { outcome: { status: 'routed', choice: 'soporte' }, source: 'model', trace }

const gate = await gateDecision({
  decider,
  state: { tool: 'borrar_usuario' },
  checks: {
    firmado: { kind: 'noul', instructions: '¿La petición está firmada?' },
    permitido: { kind: 'noul', instructions: '¿El rol lo permite?' },
  },
  approve: 'LLAMAR',
  block: 'BLOQUEAR',
  review: 'REVISAR',
});
// { outcome: { row: 'aprobar', exit: 'LLAMAR' }, source: 'code', trace }

const shadow = await shadowScreen({
  decider,
  state: {},
  items: [{ id: 'firmado', value: 1, question: { kind: 'noul', instructions: '¿Firmado?' } }],
});
console.log(shadow.wouldProcess, shadow.wouldHide, shadow.wouldAsk, shadow.unavailable);
console.log(renderTrace(shadow.trace));
```

`companionNoul` lee primero el noul (`about_any`, clave configurable con `noulKey`; no puede llamarse `product`): si el noul dice "no", el `choice` ni se usa. Si el juicio no está disponible, con `onUnavailable: 'fail-open'` y un `choice` suficiente (`productSure`) enruta; si no, pasa una sugerencia a una persona (`source: 'human'`). Por omisión es `fail-closed`.

`gateDecision` usa `GATE_THRESHOLDS` (`yes: 0.9`, `no: 0.1`) y las filas de `gateRows` salvo que pases `rows`: una duda no disponible nunca cae en la fila de aprobación. `shadowScreen` ejecuta la misma lógica sin efectos y solo reporta qué habría procesado, ocultado o preguntado.

### Score, tabla de verdad, breaker y cascada

```ts
import {
  compoundScore, evaluateTruthTable, circuitBreaker, verifiedCascade, DecisionError, formatDecision,
} from '@chicken-dinner/decisions';
import { fakeDecider, answersFrom, choiceResult, scriptedDecider, noulResult } from '@chicken-dinner/decisions/testing';

const score = compoundScore({
  values: { claridad: 0.9, evidencia: 0.7 },
  weights: { claridad: 0.6, evidencia: 0.4 },
});
// { status: 'ok', score: 0.82, used: ['claridad', 'evidencia'] }
compoundScore({ values: { claridad: 0.9 }, weights: { claridad: 0.6, evidencia: 0.4 } });
// { status: 'unavailable', reasons: ['evidencia'] }

const tabla = evaluateTruthTable(
  [
    { label: 'bloquear', when: [{ kind: 'atMost', key: 'riesgo', value: 0.1 }], exit: 'BLOQUEAR' },
    { label: 'aprobar', when: [{ kind: 'atLeast', key: 'riesgo', value: 0.9 }], exit: 'APROBAR' },
    { label: 'revisar', when: [], exit: 'REVISAR' },
  ],
  { facts: { pais: 'ES' }, probabilities: { riesgo: 0.95 } },
);
// { status: 'matched', row: 'aprobar', exit: 'APROBAR', trace }

const flaky = scriptedDecider([
  new DecisionError('unavailable', 'timeout'),
  new DecisionError('unavailable', 'timeout'),
  new DecisionError('unavailable', 'timeout'),
  answersFrom({ q: noulResult('q', 0.8) }),
]);
const guarded = circuitBreaker(flaky, { threshold: 3, policy: 'fail-open' });
// en el tercer fallo abre; las siguientes llamadas devuelven 'skipped' sin llamar al proveedor
console.log(guarded.state); // { failures, open, trips }
guarded.reset();

const verifier = fakeDecider(() =>
  answersFrom({
    support: choiceResult('support', 'supported', 0.96, {
      supported: 0.96, unsupported: 0.02, declined: 0.02,
    }),
  }),
);
const cascade = await verifiedCascade({
  decider: verifier,
  state: { contexto: '...', pregunta: '...' },
  tiers: [{ id: 'barato', propose: async () => 'respuesta propuesta' }],
  accept: 0.8,
});
// { outcome: { route: 'send', model: 'barato', answer, verdicts }, source: 'model', trace }
console.log(formatDecision(cascade));
```

`compoundScore` no sustituye una señal ausente por cero: devuelve `unavailable` con las claves faltantes. `evaluateTruthTable` bloquea la tabla si falta una probabilidad usada por alguna condición (o si la declaras en `unavailable`) en lugar de evaluarla como falsa. `circuitBreaker` propaga el error que abre el circuito; a partir de ahí emite `skipped` con la política indicada. `verifiedCascade` propone por niveles, verifica con Jev (`supported` / `unsupported` / `declined`), escala al siguiente nivel y, si nada sirve, entrega a una persona (`handoff`).

## Arquitectura

```
src/
  types.ts             Question/Answer, Decider, JudgmentResult, Verdict, umbrales y FailPolicy
  errors.ts            DecisionError con códigos estables
  judgments.ts         lectura estricta: probabilityOf, choiceProbability, verdictFromAnswer
  thresholds.ts        umbrales por riesgo y bandas yes / middle / no
  truth-table.ts       tablas de verdad declarativas; una condición sin respuesta bloquea
  compound.ts          score compuesto: pesos en código, señal ausente contamina
  fanout.ts            fan-out especulativo: todas las preguntas en una sola request
  trace.ts             TraceBuilder, TraceEntry, Decision, renderTrace, formatDecision
  patterns.ts          screenWithNoul, shadowScreen, companionNoul, gateDecision, gateRows
  breaker.ts           circuitBreaker fail-open sobre cualquier Decider
  cascade.ts           verifiedCascade: proponer, verificar con Jev, escalar, entregar
  transport.ts         HttpTransport inyectable, fetchTransport y resolveEndpoint
  adapter-decisions.ts createDecisionsDecider contra el endpoint alpha de Decisions
  testing.ts           fakes (fakeDecider, scriptedDecider, *Result), exportado como /testing
  index.ts             API pública
```

**El puerto.** `Decider.evaluate({ state, questions, model? })` devuelve un `AnswerMap` con un `JudgmentResult` por pregunta: `answered` (con `probability`/`confidence`), `unknown` (respuesta ausente, rechazo o mal formada) o `skipped` (circuito abierto, con su `policy`). Es el único punto de acoplamiento: da igual un fake, el adapter HTTP o un decorator.

**La traza.** Cada patrón devuelve `Decision<O> = { outcome, source, trace }`, con `source` en `code | model | human | fallback`. `TraceBuilder` registra entradas `code`, `judgment` (pregunta, valor y detalle), `human` y `unavailable`; `renderTrace` y `formatDecision` las hacen legibles. Queda constancia de qué decidió el código, qué juzgó el modelo (con su probabilidad) y qué se dejó a una persona.

**Fail-open y la regla de oro.** `onUnavailable` define qué hacer cuando falta el juicio: por omisión `fail-open` en pantalla y sombra, `fail-closed` en compañera, gate y cascada. Un error de API nunca es un "no" ni una lista vacía: se convierte en `unknown`/`skipped`, se anota en la traza y la política del llamador decide. `fanOut` además sanea probabilidades no finitas o fuera de `[0, 1]` antes de que lleguen a un umbral.

## Supuestos no verificados contra la API real

El adapter HTTP está escrito contra la documentación, pero no se ha contrastado con un servicio real ni con el gateway real. En particular:

- **Forma de `criteria`.** `wireQuestion` serializa un `noul` como `{ type, instructions, criteria: { true, false } }` (solo si `trueCriteria`/`falseCriteria` están presentes) y un `score` como `{ type, instructions, criteria: string[] }`. La forma exacta que acepta el endpoint no está verificada en vivo.
- **Campos opcionales.** `ScoreAnswer` admite `confidence`, `probabilities` y `legend`, pero `parseAnswer` solo lee `score`; no se sabe si el endpoint los devuelve ni con qué nombres. Tampoco está verificado que `probabilities` venga siempre en `choice`.
- **Códigos de error.** `DECISION_ERROR_CODES` (`invalid_option`, `invalid_question`, `invalid_answer`, `transport`, `http`, `protocol`, `unavailable`) son propios del paquete; el mapeo de estados HTTP y de errores del proveedor a `http`/`protocol` es una suposición.
- **Endpoint alpha y modelo.** La ruta `api/alpha/decisions` y el modelo por omisión `typesafe/jev-1.13` (`DEFAULT_JEV_MODEL`) pueden cambiar: no hay contrato de estabilidad verificado.
- **Semántica de `refusal`.** Se traduce a `unknown` con el motivo fijo «el proveedor rechazó la pregunta». No se ha verificado si existen otros tipos de rechazo ni qué campos de motivo devuelve.
- **Gateway de Sprites.** La ruta `https://api.sprites.dev/v1/gateway/<provider>/<connection_id>/<path>` y el proveedor concreto para OpenRouter/Typesafe no se han probado en vivo; que `api/alpha/decisions` sea aceptado como `<path>` es una suposición.
- **Modo token.** `resolveEndpoint` acepta rutas relativas de varios segmentos (como el `DECISIONS_PATH` por omisión, `api/alpha/decisions`) y `../` se rechaza. La forma exacta de la ruta en el endpoint real sigue sin contrastarse en vivo.

URLs oficiales consultadas:

- https://docs.typesafe.ai/patterns/companion-noul.md
- https://docs.typesafe.ai/patterns/noul-screen.md
- https://docs.typesafe.ai/patterns/fan-out.md
- https://www.typesafe.ai/blog/dont-call-it-a-decision-model
- https://openrouter.ai/docs/cookbook/evaluate-and-optimize/jev-verified-cascade.md
- https://openrouter.ai/docs/cookbook/building-agents/gate-tool-calls-with-jev.md
- https://openrouter.ai/docs/api/api-reference/alphadecisions/submit-a-decisions-request.md
- `https://api.sprites.dev/v1/gateway/<provider>/<connection_id>/<path>`

## Pruebas

```sh
node --test "packages/decisions/test/**/*.test.ts"
node C:/Users/solan/Documents/Personal/Startup/agente-accion-de-gracias/toolchain/node_modules/typescript/bin/tsc -p packages/decisions/tsconfig.json
```

`test/package.json` señala a `test/index.ts` como entrada del directorio para que `node --test packages/decisions/test/` funcione en Node 24; ese archivo sólo importa las dos suites (`core.test.ts` y `transport.test.ts`), sin duplicarlas ni saltarlas. Los fakes de `@chicken-dinner/decisions/testing` cubren los patrones sin red; el adapter HTTP se prueba inyectando un `HttpTransport`.
