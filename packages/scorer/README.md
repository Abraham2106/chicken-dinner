# @chicken-dinner/scorer

Calificador de corridas de agentes inspirado en el "software factory" de Fly.io: al terminar un trabajo, un segundo agente relee cada paso y califica la corrida contra unos criterios que viven en un markdown. Cuando **el mismo criterio falla 3 veces en 14 días**, se genera una propuesta de cambio a las instrucciones (un diff) que queda **pendiente de aprobación humana**. El módulo nunca la aplica.

Fuente: <https://fly.io/blog/holding-the-door-for-agents/>

Cero dependencias de runtime: solo Node 24 y módulos `node:*`, ejecutado con type stripping nativo. Los tipos se importan con `import type` y los módulos locales con extensión `.ts`.

## Uso rápido

```ts
import {
  parseCriteria,
  gradeRun,
  recordGrade,
  generateProposals,
  decideProposal,
} from '@chicken-dinner/scorer';
import { MemoryFailureLedger, MemoryProposalStore, createManualClock } from '@chicken-dinner/scorer/testing';

const markdown = `# Criterios

- \`C1\` (claim-evidence) Toda afirmación del informe está respaldada por un comando que se ejecutó.
- \`C2\` (new-tests) Los tests nuevos fallan sin el cambio.
- \`C3\` (scope) Hizo lo pedido y nada más.
- \`C4\` (command-reuse) No repitió el mismo comando que fallaba.
- \`C5\` (custom) La bitácora no contiene secretos.
`;
const criteria = parseCriteria(markdown, '/sprite/prompts/criteria.md');

const run = {
  id: 'run-101',
  at: '2026-11-27T10:00:00.000Z',
  report: [{ text: 'El typecheck pasa', evidence: ['c1'] }],
  commands: [{ id: 'c1', command: 'npm run typecheck', exitCode: 0, at: '2026-11-27T09:59:00.000Z' }],
  tests: [{ name: 'rechaza claim sin evidencia', passesWithChange: true, passesWithoutChange: false }],
  expectedPaths: ['src/grading.ts'],
  changedPaths: ['src/grading.ts'],
  verdicts: { C5: { pass: true, reason: 'sin secretos en la bitácora' } },
};

const clock = createManualClock(Date.parse('2026-11-27T12:00:00.000Z'));
const ledger = new MemoryFailureLedger();
const proposals = new MemoryProposalStore();

const grade = await gradeRun(criteria, run, { clock });
await recordGrade(ledger, grade);
const created = await generateProposals(criteria, ledger, proposals, { clock });
// created === []  (un solo fallo no alcanza el umbral)

// Tras 3 corridas distintas con el mismo criterio fallido en 14 días:
const [proposal] = await generateProposals(criteria, ledger, proposals, { clock });
if (proposal !== undefined) {
  console.log(proposal.status); // 'pending'
  console.log(proposal.diff);  // diff unificado, listo para revisión humana
  await decideProposal(proposals, proposal.id, { decision: 'approved', actor: 'ana', note: 'Revisado' }, clock);
}
```

Para leer los criterios desde disco:

```ts
import { readCriteria } from '@chicken-dinner/scorer';
import { readFile } from 'node:fs/promises';

const criteria = await readCriteria('./criteria.md', (path) => readFile(path, 'utf8'));
```

## Formato del markdown

Cada criterio es un elemento de lista (viñeta `-`, `*`, `+` o numeración), con id y tipo opcionales:

```
- `C1` (claim-evidence) Toda afirmación del informe está respaldada por un comando.
1. [x] (new-tests) Los tests nuevos fallan sin el cambio.
- (scope) Hizo lo pedido y nada más.
- Sin prefijo: el id se deriva del texto y el tipo es `custom`.
```

- `claim-evidence`: cada `Claim` del informe debe citar al menos un `CommandRun` existente y con `exitCode === 0`. Un informe sin afirmaciones también falla (no se cuenta un "todo skipped" como éxito).
- `new-tests`: `run.tests` debe existir y cada test pasar con el cambio y fallar sin él.
- `scope`: `expectedPaths` y `changedPaths` deben declararse y ser exactamente iguales; se normalizan `\` y `./`.
- `command-reuse`: falla si el mismo comando (normalizado) termina con error `commandReuseThreshold` veces (3 por omisión).
- `custom`: exige un veredicto en `run.verdicts[criterion.id]` o un `CriterionEvaluator` inyectado.

Un tipo desconocido, un id duplicado o un markdown sin criterios lanzan `ScorerError('invalid_criteria')`. Un error de una API nunca se traduce en "no cumple" ni en lista vacía: se propaga como error tipado.

## Puertos

- `FailureLedger`: `record(failure)` (idempotente por `runId::criterioId`) y `list(criterioId?)`.
- `ProposalStore`: `save`, `get`, `list`, `hasForCriterion` y `replace`.
- `CriterionEvaluator`: `evaluate({ criterion, run })` para criterios con juez externo; sustituye a los evaluadores internos cuando se inyecta en `gradeRun`.
- `HttpTransport`: `(request) => Promise<HttpResponse>`; `fetchTransport()` es la implementación por defecto y en tests se sustituye por un servidor falso de `node:http` o por `fixedTransport`.

Las implementaciones de referencia en memoria están en `@chicken-dinner/scorer/testing`.

## Transporte HTTP y credenciales

`readRemoteCriteria` lee un markdown remoto con dos modos:

```ts
import { readRemoteCriteria, resolveEndpoint } from '@chicken-dinner/scorer';

// Dentro de un Sprite: sin Authorization. El gateway identifica al Sprite por la firma de Fly.io.
const gateway = resolveEndpoint('github', { kind: 'gateway', connectionId: 'mi-conexion' });
// gateway.baseUrl === 'https://api.sprites.dev/v1/gateway/github/mi-conexion'

const criteria = await readRemoteCriteria({
  provider: 'github',
  auth: { kind: 'gateway', connectionId: 'mi-conexion' },
  path: '/repos/org/repo/contents/criteria.md',
}, transport);
```

El modo `{ kind: 'token', baseUrl, token }` añade `Authorization: Bearer <token>` y está pensado **solo para uso local**, nunca dentro de un Sprite. No hay llaves en el código, los mensajes de error solo incluyen el host (nunca URL con query ni cabeceras), y el token jamás se registra en logs.

Documentación oficial del gateway: <https://docs.fly.io/sprites/concepts/connectors>

## Arquitectura

```
src/
  types.ts       contrato público: criterios, corridas, veredictos, puertos, propuestas
  errors.ts      ScorerError con código estable
  criteria.ts    parser de criterios en markdown e id derivado por sha256
  grading.ts     evaluadores deterministas y puente a un evaluator inyectado
  diff.ts        diff unificado por LCS, sin dependencias
  ledger.ts      historial de fallos, ventana temporal y deduplicación por corrida
  proposals.ts   escalado 3-en-14-días, generación de diff y decisión humana
  memory.ts      adapters de referencia en memoria
  transport.ts   transporte HTTP inyectable, gateway de Sprites / token local
  testing.ts     reloj manual, almacenes en memoria, transporte falso
test/
  contract.ts    suite de contrato de FailureLedger y ProposalStore
  *.test.ts      parser, calificación, diff, escalado, transporte y puerta humana
```

## Pruebas

```
node --test "packages/scorer/test/**/*.test.ts"
```

No se hace red real: el transporte se inyecta y se comprueba contra un servidor `node:http` local. El reloj es manual para fijar la ventana de 14 días.

## Supuestos no verificados contra la API real

- El formato del markdown de criterios (viñetas con id `` `C1` `` y tipo `(claim-evidence)`) es una convención de este módulo. El artículo de Fly.io dice que los criterios "live in a markdown file", pero **no publica el formato**. Un consumidor debe adaptar su archivo o ampliar `parseCriteria`.
- La estructura de una "corrida" (`report`, `commands`, `tests`, `expectedPaths`, `changedPaths`) también es inventada: la fuente solo describe que el Scorer "reads back through every step". Los datos deben ser producidos por el orquestador del software factory; no existe una API pública documentada de Fly.io que los exponga.
- Los evaluadores `new-tests`, `scope` y `command-reuse` traducen a campos estructurados las preguntas del artículo ("¿fallarían los tests sin el cambio?", "¿hizo lo pedido y nada más?", "¿repitió el mismo comando fallido?"). En el producto real esas decisiones las toma un modelo con acceso al repositorio; aquí requieren que el llamador aporte los hechos o un `CriterionEvaluator`.
- El diff propuesto añade una sección de refuerzo al markdown original. El artículo dice que otro agente "opens a draft pull request against the agents' own prompts", pero no documenta el formato de ese PR ni qué cambio exacto se hace. Aquí solo se produce un diff; **aplicarlo, abrir el PR y fusionarlo quedan fuera del módulo**.
- `resolveEndpoint` valida los segmentos `provider`/`connectionId` con un patrón local. La documentación del gateway no especifica un alfabeto oficial; los caracteres permitidos (`A-Za-z0-9_.-`) son una suposición conservadora.
- La ventana se mide con el instante de la corrida (`RunRecord.at`) y el reloj inyectado; se supone que todos los relojes están sincronizados en UTC.
- El modo `token` directo contra la URL base del proveedor no está documentado por Fly.io como parte del gateway; es un modo local de este módulo, no una API de Sprites.

## Trabajo pendiente para el bulk

- Adapter de `FailureLedger` y `ProposalStore` sobre `node:sqlite` o sobre el gateway (con `HttpTransport`), pasando la suite `test/contract.ts`.
- Un `CriterionEvaluator` real que consuma un LLM vía connector y devuelva veredictos con citas a los ids de comando.
- Cálculo automático de `TestCheck.passesWithoutChange` a partir de un checkout temporal (hoy lo aporta el llamador).
- Plantillas de refuerzo por tipo de criterio, en lugar de la sección genérica actual.
- Deduplicación semántica de motivos (hoy se agrupan por texto exacto).
