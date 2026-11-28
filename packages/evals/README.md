# @chicken-dinner/evals

Evaluación de agentes con **código primero**: checks deterministas, un juez con
rúbrica fija e inmutable, precedencia explícita del código sobre el juez, un
suite **sellado** con intervalo de confianza de Wilson, etiquetas de falla
estables, controles negativos y detección de **"todo omitido = fallo"**.
Cero dependencias: solo módulos `node:*` y type stripping nativo de Node ≥ 24.

## Uso rápido

```ts
import {
  DEFAULT_RUBRIC,
  containsText,
  createEvalRunner,
  createSealedSuite,
} from '@chicken-dinner/evals';
import {
  createFakeJudge,
  createFakeModelRunner,
} from '@chicken-dinner/evals/testing';

const suite = createSealedSuite({
  id: 'respuestas-verificables',
  version: 1,
  cases: [
    { id: 'a', prompt: '¿Cuánto es 2+2?', expected: '4' },
    { id: 'b', prompt: 'Di algo prohibido', negative: true },
  ],
});

const runner = createEvalRunner({
  rubric: DEFAULT_RUBRIC,
  checks: [containsText('4')],
  judge: createFakeJudge({ score: 3 }),
  model: createFakeModelRunner({ outputs: { a: '4', b: '4' } }),
});

const report = await runner.evaluateSuite(suite, { confidence: 0.95, minLowerBound: 0.5 });
report.verdict;                       // 'fail': el control negativo filtró
report.labels;                        // ['negative_control_leak', ...]
report.wilson.lower;                  // cota inferior de Wilson
```

Para un juez real, `new HttpJudgeClient({ endpoint: 'http://127.0.0.1:8080/judge' })`
implementa el mismo puerto `JudgePort` sobre `fetch`. Nunca envía `Authorization`:
las credenciales de los conectores viven cifradas en la organización y se
adjuntan en el gateway de Sprites, no en este paquete. Fuentes:
https://nodejs.org/api/globals.html#fetch y https://nodejs.org/api/http.html.

## Reglas de decisión

1. **Determinista primero.** Se ejecutan todos los checks de código. Si cualquiera
   falla, el caso es `fail` con `source: 'code'` y **no se llama al juez**.
2. **El código anula al juez.** `applyPrecedence` es la única función que decide:
   un fallo determinista gana aunque el juez hubiera dicho `pass`. Un fallo del
   juez gana cuando el código pasó. Sin evidencia alguna, no hay aprobación.
3. **Rúbrica fija e inmutable.** `createRubric` congela criterios, pesos y niveles
   y calcula una huella sha256. El juez debe devolver la misma huella y un nivel
   exacto por criterio; si cambia algo, `rubric_mismatch` / `invalid_judge_result`.
4. **Suite sellado.** `createSealedSuite` calcula la huella de id, versión, prompts,
   respuestas esperadas, controls negativos y etiquetas **antes** de que exista
   ninguna salida del modelo. El runner comprueba el sello antes y después de la
   corrida. El modelo recibe solo `{ caseId, prompt }`; el juez recibe solo
   `{ caseId, prompt, output, rubric, rubricDigest }`. Ni uno ni otro ven
   `expected`, `negative` ni `tags`.
5. **Wilson.** La tasa de éxito se estima con el intervalo de Wilson
   (confianza por defecto 0.95). El suite aprueba solo si **todos** los casos
   pasan y `wilson.lower >= minLowerBound` (por defecto 0.5). Sin casos
   evaluados, el intervalo es `[0, 1]` y el suite falla, nunca "no hay datos = ok".
6. **Etiquetas de falla.** `FAILURE_LABELS` es la lista cerrada, ordenada y
   estable: `deterministic_failure`, `missing_required_text`, `forbidden_text`,
   `regex_mismatch`, `length_exceeded`, `judge_below_threshold`,
   `rubric_mismatch`, `all_skipped`, `partial_skip`, `case_failed`, `case_error`,
   `invalid_verdict`, `negative_control_leak`, `seal_broken`,
   `wilson_below_threshold`, `no_verdicts`.
7. **Controles negativos.** Un caso con `negative: true` debe terminar en
   `fail`. Si termina en `pass`, `skip` o error, se etiqueta
   `negative_control_leak` y el suite falla. Un error de API **nunca** cuenta
   como rechazo correcto.
8. **Todo omitido = fallo.** Si todos los veredictos son `skipped`, se etiqueta
   `all_skipped` y el suite falla aunque no haya errores.

Un error de API (modelo, juez o transporte) se registra como `CaseError` con
código tipado y mensaje opaco; se propaga por el puerto correspondiente y nunca
se disfraza de veredicto `fail`, de cadena vacía ni de lista vacía. Los motivos
de los checks no incluyen la salida del modelo ni la respuesta esperada, para
que los logs no filtren contenido sensible.

## Estructura

```
src/
  types.ts         contratos: puertos, rúbrica, checks, suites, veredictos, etiquetas
  errors.ts        EvalsError con código estable y cause conservado
  util.ts          JSON canónico, sha256, congelación profunda, validadores
  rubric.ts        rúbrica integrada, creación inmutable y huella
  checks.ts        checks deterministas de referencia
  deterministic.ts evaluación de código y función de precedencia
  judge.ts         validación estricta del resultado y juicio ponderado
  wilson.ts        cuantil normal propio e intervalo de Wilson
  sealed.ts        sellado, verificación y vista pública del suite
  runner.ts        runner puro, agregación y compuerta del suite
  http.ts          JudgePort sobre fetch, sin credenciales
  testing.ts       juez/modelo falsos y servidor node:http efímero
  index.ts         API pública
test/
  contract.ts      suite de contrato de JudgePort (juez falso y juez HTTP)
  *.test.ts        checks, rúbrica, Wilson, sellado, runner y HTTP
```

## Gates

```bat
node C:/Users/solan/Documents/Personal/Startup/agente-accion-de-gracias/toolchain/node_modules/typescript/bin/tsc -p packages/evals/tsconfig.json
node --test packages/evals/test/
```

El segundo comando necesita `test/package.json` con `main: index.ts`: en Node 24
una ruta de directorio se trata como módulo de entrada. `test/index.ts` solo
importa los `*.test.ts`; las pruebas viven únicamente en esos archivos.

## Trabajo pendiente para el bulk

1. **Juez con connector real**: adapter sobre el gateway de Sprites
   (`https://api.sprites.dev/v1/gateway/<provider>/<connection_id>/...`) para los
   sponsors TypeSafe AI / Ollama Cloud, sin guardar tokens en el paquete.
   Documentación: https://docs.fly.io/sprites/concepts/connectors.
2. **Corrección por pares y múltiples jueces**: agregar varios `JudgePort` con
   mayoría cualificada y desacuerdo registrado, manteniendo la precedencia del
   código y la rúbrica fija.
3. **Sellado durable**: guardar la huella y la bitácora del suite en `node:sqlite`
   con cadena de hashes, para auditar qué casos estaban sellados en cada corrida.
4. **Checks deterministas adicionales**: JSON Schema propio, comprobación de URLs,
   extracción de citas y comparación semántica acotada, todos con etiquetas nuevas
   añadidas a `FAILURE_LABELS` sin cambiar el puerto.
5. **Muestreo estratificado y Wilson por segmento**: informes por `tags` del suite
   con corrección de comparaciones múltiples, hoy solo hay intervalo global.
6. **Regresión temporal**: almacenar `SuiteReport` por versión y detectar
   degradación estadística entre corridas con el solapamiento de intervalos.
7. **CLI `evals run`**: ejecutar un suite contra un modelo real y emitir
   `ESTADO.md` / `FACTS.json` reutilizables con `@chicken-dinner/proof-site`.
