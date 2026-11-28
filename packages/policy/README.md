# @chicken-dinner/policy

Capa de gobierno que se aplica antes de cada llamada a un modelo, a una tool, a la red de un agente, a una mÃ¡quina, a un archivo o a un pago.
Sin dependencias: solo `node:*` y las APIs globales de Node 24. TypeScript se ejecuta con el type stripping nativo.

Piezas:

| Pieza | QuÃ© hace |
|---|---|
| Motor de reglas | PolÃ­ticas JSON con `allow`, `deny` y `require-approval` sobre acciones tipadas. Deny gana siempre. |
| Presupuestos | LÃ­mites de llamadas, tokens y USD por minuto, hora, dÃ­a o corrida, contabilidad por usuario, agente, tool o global. Reservar antes, liquidar con el costo real despuÃ©s. |
| Guardia de red | Allowlist y denylist de hosts con comodines, bloqueo de loopback, privadas, link-local, CGNAT y metadata de nube. IPv4, IPv6 y CIDR a mano. |
| Aprobaciones | Cola de solicitudes con TTL, eventos y un resolvedor que pausa la acciÃ³n hasta respuesta o timeout. |
| RedacciÃ³n | Enmascara tokens comunes (`sk-`, `ghp_`, `xoxb-`, `AKIA`, JWT, Bearer) y claves sensibles en objetos anidados. |
| AuditorÃ­a | Registro append-only con hash encadenado SHA-256 y verificaciÃ³n de integridad. |
| Gobernador | Compone todo en un orden fijo y devuelve un veredicto con su etapa y su motivo. |

## Uso rÃ¡pido

```ts
import {
  createGovernor,
  parsePolicy,
  ApprovalQueue,
  AuditLog,
  createMemoryCounterStore,
} from '@chicken-dinner/policy';

const policy = parsePolicy({
  id: 'produccion',
  version: 1,
  default: 'deny',
  rules: [
    { id: 'modelos-baratos', effect: 'allow', priority: 10, when: { kind: 'llm.call', name: 'gpt-4o-mini' } },
    { id: 'modelo-caro', effect: 'require-approval', priority: 10, when: {
      kind: 'llm.call',
      conditions: [{ path: 'estimate.usd', op: 'gt', value: 1 }],
    } },
    { id: 'sin-metadata', effect: 'deny', priority: 100, when: { kind: 'net.fetch', name: 'http://169.254.169.254/*' } },
    { id: 'web', effect: 'allow', when: { kind: 'net.fetch' } },
  ],
  budgets: [
    { id: 'usuario-dia', scope: 'user', window: 'day', limit: { usd: 5, calls: 500 } },
    { id: 'corrida', scope: 'global', window: 'run', limit: { tokens: 200_000 } },
  ],
});

const queue = new ApprovalQueue({ ttlMs: 5 * 60_000 });
const audit = await AuditLog.open(myAuditSink);   // ver "AuditorÃ­a"

const governor = createGovernor({
  policy,
  network: { policy: { allowHosts: ['*.ejemplo.com'] } },
  approvals: { queue, timeoutMs: 5 * 60_000 },
  audit,
});

const verdict = await governor.govern({
  kind: 'llm.call',
  name: 'gpt-4o-mini',
  subject: { user: 'ana', agent: 'planner', run: 'run-42' },
  attributes: { provider: 'openai' },
  estimate: { tokens: 1500, usd: 0.002 },
});

if (!verdict.allowed) {
  console.log(verdict.stage, verdict.reason); // "policy", "Denegado por la regla ..."
} else {
  const respuesta = await llamarAlModelo();
  await governor.settle(verdict.reservation.id, { tokens: respuesta.usage.total, usd: 0.0019 });
}
```

Si la llamada no llega a ejecutarse, libÃ©rala sin cobrar con `governor.cancel(verdict.reservation.id)`.

## Motor de reglas

Orden de evaluaciÃ³n:

1. Si alguna regla `deny` coincide, gana `deny`. La prioridad no cambia eso.
2. Si no, gana `require-approval` si alguna coincide.
3. Si no, gana `allow` si alguna coincide.
4. Si ninguna coincide, se aplica `default` (por omisiÃ³n `deny`).

Dentro del mismo efecto gana la de mayor `priority` (por omisiÃ³n 0; en empate, la primera del documento). La decisiÃ³n incluye todas las coincidencias y una explicaciÃ³n en texto:

```ts
import { evaluate, parseAction } from '@chicken-dinner/policy';

const d = evaluate(policy, parseAction({ kind: 'net.fetch', name: 'http://169.254.169.254/latest', subject: {}, attributes: {} }));
d.outcome;       // 'deny'
d.rule?.id;      // 'sin-metadata'
d.explanation;   // 'Denegado por la regla "sin-metadata" (efecto deny, prioridad 100) ...'
```

Matchers de `when` (todos deben cumplirse):

- `kind`: un kind o una lista. Kinds: `llm.call`, `tool.invoke`, `net.fetch`, `machine.exec`, `machine.create`, `file.write`, `payment.spend`.
- `name`: glob o lista de globs. Sin separador, `*` y `**` cubren cualquier secuencia (tambiÃ©n `/`) y `?` un carÃ¡cter.
- `subject`: globs por clave (`user`, `agent`, `tool`, `run`). La clave debe existir.
- `attributes`: literal, `{ "glob": "prod*" }`, `{ "oneOf": [...] }` o `{ "exists": true|false }`.
- `conditions`: `{ "path": "estimate.usd" | "estimate.tokens" | "estimate.calls" | "attributes.<clave>", "op": "gt|gte|lt|lte|eq|ne", "value": n }`.

Un documento con propiedades desconocidas, ids duplicados o tipos incorrectos falla con `PolicyError` y la ruta exacta (`$.rules[2].when.kind`).

## Presupuestos

Declarados en la polÃ­tica o creados directamente:

```ts
import { BudgetManager, createMemoryCounterStore } from '@chicken-dinner/policy';

const budgets = new BudgetManager({
  rules: [{ id: 'dia', scope: 'user', window: 'day', limit: { calls: 100, usd: 2 } }],
  store: createMemoryCounterStore(),   // inyectable: cualquier CounterStore con transact atÃ³mico
});

const r = await budgets.reserve({ user: 'ana' }, { usd: 0.5 });
if (r.ok) await budgets.settle(r.reservation.id, { usd: 0.31 }); // libera la diferencia
else console.log(r.budgetId, r.dimension, r.current, r.requested, r.limit);
```

- Ventanas: `minute`, `hour`, `day`, `run` (la corrida se identifica por `subject.run`).
- Ãmbitos: `global`, `user`, `agent`, `tool`. Un sujeto ausente comparte el cupo `anonymous`.
- Las reservas retienen cupo hasta `settle` o `cancel`. Vencen a los 15 minutos por omisiÃ³n (`holdTtlMs`); `sweep()` las libera.

## Guardia de red

```ts
import { createNetworkGuard } from '@chicken-dinner/policy';
import { promises as dns } from 'node:dns';

const guard = createNetworkGuard(
  { allowHosts: ['api.github.com', '*.openai.com'], denyHosts: ['**.evil.com'], schemes: ['https'], ports: [443] },
  // Opcional: (host) => Promise<string[]> para frenar DNS rebinding.
  (host) => dns.resolve4(host),
);

await guard.check('https://api.openai.com/v1/models'); // { allowed: true, ... }
await guard.check('https://169.254.169.254/latest');   // { allowed: false, code: 'metadata_address', ... }
```

- `*.openai.com` cubre cualquier profundidad de subdominio, sin el apex. `?` cubre un carÃ¡cter.
- Siempre bloqueado: metadata (`169.254.169.254`, `fd00:ec2::254`, `metadata.google.internal`), aunque `allowPrivate` sea `true`.
- Bloqueado salvo `allowPrivate`: loopback, privadas (RFC 1918 y `fc00::/7`), link-local, CGNAT, documentaciÃ³n, multicast y reservadas.
- Las formas alternativas de IPv4 (`0x7f.1`, `2130706433`, `0177.0.0.1`) se normalizan antes de clasificar.

Utilidades puras: `parseIp`, `parseIPv4`, `parseIPv6`, `formatIp`, `parseCidr`, `ipInCidr`, `classifyIp`.

## Aprobaciones humanas

```ts
import { ApprovalQueue, awaitApproval } from '@chicken-dinner/policy';

const queue = new ApprovalQueue({ ttlMs: 10 * 60_000 });
queue.subscribe((evento) => notificarOperador(evento.type, evento.request));

const pedido = queue.create({ kind: 'payment.spend', summary: 'pagar 40 USD a ACME', subject: { user: 'ana' } });

// Operador, desde otro proceso o una UI:
queue.approve(pedido.id, 'maria', 'confirmado');   // o queue.reject(pedido.id, 'luis', 'monto alto')

// Quien espera:
const final = await awaitApproval(queue, pedido.id, { timeoutMs: 10 * 60_000 });
final.status; // 'approved' | 'rejected' | 'expired'
```

Estados: `pending`, `approved`, `rejected`, `expired`. Una solicitud vencida por TTL no puede aprobarse. El resumen que se muestra al operador ya llega redactado cuando la crea el gobernador.

## RedacciÃ³n de secretos

```ts
import { redactText, redactValue } from '@chicken-dinner/policy';

redactText('usa Bearer abc.def-123 con sk-abcdefghijklmnopqrstuv');
// 'usa Bearer [REDACTED:bearer-token] con [REDACTED:openai-key]'

redactValue({ config: { password: 'x', headers: { authorization: 'Basic zz' } }, nota: 'ok' });
// { config: { password: '[REDACTED:sensitive-key]', headers: { authorization: '[REDACTED:sensitive-key]' } }, nota: 'ok' }
```

Tipos detectados: `openai-key`, `github-token`, `slack-token`, `aws-access-key`, `jwt`, `bearer-token`, `secret-assignment`, y `sensitive-key` por nombre de clave.

## AuditorÃ­a

```ts
import { AuditLog, verifyChain, type AuditSink } from '@chicken-dinner/policy';

const log = await AuditLog.open(sink);              // falla si la cadena existente estÃ¡ rota
const entrada = await log.record({ kind: 'file.write', name: '/x', subject: {}, outcome: 'deny',
  stage: 'policy', ruleId: 'no-escribir', reason: '...' });

await log.verify();                                  // { ok: true, length } o { ok: false, index, reason }
```

Cada registro guarda `prevHash` (el hash del anterior; el gÃ©nesis son 64 ceros) y su propio `hash` (SHA-256 del contenido con claves ordenadas). Alterar, borrar o reordenar un registro rompe la cadena. `AuditSink` solo expone `append` y `readAll`. Si el sink falla, el gobernador deniega la acciÃ³n (fail closed) y libera la reserva.

## Fakes

```ts
import { createFakeGovernor, createManualClock } from '@chicken-dinner/policy/testing';

const { governor, clock, queue, sink } = await createFakeGovernor({
  policy: { id: 'test', version: 1, rules: [{ id: 'ok', effect: 'allow' }] },
  approvals: 'manual',      // 'approve' | 'reject' responden al instante
  dns: { 'files.test': ['93.184.216.34'] },
});
```

## Pruebas

```sh
node --test "packages/policy/test/**/*.test.ts"
node C:/Users/solan/Documents/Personal/Startup/agente-accion-de-gracias/toolchain/node_modules/typescript/bin/tsc -p packages/policy/tsconfig.json
```

Los tests cubren cada pieza: glob, validaciÃ³n y motor, presupuestos y TTL, red (IP, CIDR, clasificaciÃ³n, DNS), aprobaciones, redacciÃ³n, cadena de auditorÃ­a y el gobernador de punta a punta.

## Trabajo completado en bulk

- `SqliteCounterStore` realiza cada lectura y actualización de contadores con `BEGIN IMMEDIATE`; las reservas permanecen en SQLite y `BudgetManager` las recupera al reiniciarse.
- `ApprovalQueue({ sqlitePath })` restaura solicitudes y persiste decisiones; `get`, `list` y `sweep` hacen cumplir el TTL después de una pausa o reinicio.
- `SqliteAuditSink` mantiene el log append-only, guarda checkpoints cada 256 registros, rota segmentos verificados al archivo y al abrir valida el checkpoint y el tramo posterior. `AuditLog.page()` y `stream()` permiten leer por lotes.
- `HotPolicy` valida antes de reemplazar y ofrece `reloadFile` y `watchFile`; una edición inválida conserva la política activa.
- `NetworkGuard` devuelve la primera dirección pública ya clasificada. `requestPinned` conecta a esa IP mediante el callback `lookup` de Node y conserva el hostname de la URL para TLS; `requestPinnedWithRedirects` vuelve a validar y fijar cada salto y elimina credenciales al cambiar de origen.
- Se añadieron resumen/filtrado de auditoría, señales de actividad, informes de presupuesto y diagnósticos de integridad SQLite.

## Trabajo pendiente para el bulk

No quedan tareas pendientes dentro del alcance de `packages/policy`. Para solicitudes con DNS validado, los consumidores deben usar `requestPinned` o `requestPinnedWithRedirects` en lugar de `fetch`.
