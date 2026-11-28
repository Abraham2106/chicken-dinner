# @chicken-dinner/learning-loop

Ciclo de aprendizaje con tres reglas duras:

1. **Evocación antes de mostrar.** `ask()` devuelve solo pregunta y pistas;
   `reveal()` falla con `recall_required` hasta que se registran las
   evocaciones que exige la criticidad. No hay atajo, respuesta en el
   `snapshot` ni revelado silencioso tras un error del evaluador.
2. **Andamiaje que se retira.** Cada tarjeta arranca con toda su escalera de
   pistas. Un acierto **sin pista** suma racha y retira la pista más específica;
   un acierto **con pista** conserva el andamiaje; un fallo lo restaura.
3. **Brecha creer/recordar.** La confianza se pide antes de corregir. El informe
   separa `beliefMean`, `recallRate`, `signedGap` (positivo = sobreconfianza),
   `absoluteGap`, `believedKnownButFailed`, `recalledButDoubted` y `calibration`
   (`unmeasured` cuando no hay intentos: "sin datos" nunca es "calibrado").

Cero dependencias: solo módulos `node:*`, type stripping nativo de Node ≥ 24 e
imports con extensión `.ts`.

## Uso rápido

```ts
import { createMemoryLearningSession } from '@chicken-dinner/learning-loop';
import { createFakeLearningSession } from '@chicken-dinner/learning-loop/testing';

const { session, clock } = createFakeLearningSession();

await session.addCard({
  id: 'capital-francia',
  prompt: '¿Cuál es la capital de Francia?',
  answer: 'París',
  accepted: ['Paris'],
  hints: ['Es una ciudad europea', 'Empieza por P'],
});

await session.ask('capital-francia');           // sin respuesta
await session.reveal('capital-francia');        // lanza recall_required

await session.submit({
  cardId: 'capital-francia',
  recalled: 'Paris',
  confidence: 0.9,                              // creencia ANTES de corregir
  usedHint: false,
});

const result = await session.reveal('capital-francia');
result.answer;                                  // 'París', solo tras evocar
const gap = await session.report('capital-francia');
gap.signedGap;                                  // 0.9 - 1 = -0.1 (subconfianza)
clock.advance(86_400_000);                      // reloj inyectable
```

Para criticidad alta o crítica se exigen 2 o 3 evocaciones antes de revelar, la
tolerancia de brecha baja a 0.15 o 0.08 y la maestría exige calibración. La
política se puede ajustar con `createMemoryLearningSession({ criticality, policy })`
sin mutar los presets exportados.

## Puertos y errores

- `RecallEvaluator`: evaluación sin red; el incluido es exacto, normaliza
  mayúsculas, acentos, puntuación y espacios, y acepta `accepted`.
- `SessionStateStore`: estado por tarjeta; el de referencia es en memoria.
- `LearningSession`: `addCard`, `ask`, `submit`, `reveal`, `report`, `list`,
  `snapshot`. Todos los métodos son `async` para permitir adapters durables.
- `Clock`: ISO 8601 UTC inyectable (`ClockInput` admite objeto o función).
- `LearningLoopError`: `invalid_option`, `invalid_card`, `invalid_attempt`,
  `invalid_clock`, `invalid_evaluator_result`, `duplicate_card`,
  `card_not_found`, `recall_required`, `evaluation_failed`, `storage_failed`.
  Un error de la API **nunca** se convierte en "no sé", en `false`, en cadena
  vacía ni en lista vacía; la causa original se conserva en `cause`.

## Estructura

```
src/
  types.ts       contratos: sesión, evaluador, store, reloj, políticas, gap
  errors.ts      LearningLoopError con código estable
  validate.ts    validación estricta (ISO, rangos, cadenas)
  policy.ts      presets por criticidad y overrides validados
  card.ts        tarjeta inmutable y vista pública
  evaluator.ts   evaluador exacto determinista
  engine.ts      motor puro: transiciones, evocación, retirada, brecha
  session.ts     adapter en memoria sobre el motor
  testing.ts     reloj manual, evaluador falso y sesión fake real
  index.ts       API pública
test/
  contract.ts    suite de LearningSession, ejecutada contra dos adapters
  *.test.ts      motor, sesión, errores y fakes
```

## Gates

```bat
node C:/Users/solan/Documents/Personal/Startup/agente-accion-de-gracias/toolchain/node_modules/typescript/bin/tsc -p packages/learning-loop/tsconfig.json
node --test packages/learning-loop/test/
```

El segundo comando necesita `test/package.json` con `main: index.ts`: en Node 24
una ruta de directorio se trata como módulo de entrada. `test/index.ts` solo
importa los `*.test.ts`; las pruebas viven únicamente en esos archivos.

## Fuentes

- **Bjork, R. A. (1994).** *Memory and metamemory considerations in the training
  of human beings.* En J. Metcalfe & A. P. Shimamura (eds.), *Metacognition:
  Knowing about knowing* (pp. 185–205). MIT Press. Base de las "dificultades
  deseables": introducir la prueba antes del reestudio.
- **Roediger, H. L., III, & Karpicke, J. D. (2006).** *Test-enhanced learning:
  Taking memory tests improves long-term retention.* Psychological Science,
  17(3), 249–255. https://doi.org/10.1111/j.1467-9280.2006.01693.x . Base de la
  evocación obligatoria y del espaciamiento.
- **Carter** (Box, Hacksgiving 2026), tal como aparece citado en
  `docs/MODULOS-HACKSGIVING.md` para `learning-loop`, `curated-memory` y
  `provenance`: memoria curada a propósito y procedencia verificable. En este
  repo no hay una publicación verificable de esa fuente, por eso se registra su
  procedencia interna en lugar de inventar una referencia bibliográfica.

## Trabajo pendiente para el bulk

1. **Evaluador semántico con connector**: implementar `RecallEvaluator` sobre el
   gateway de Sprites (`https://api.sprites.dev/v1/gateway/<provider>/<connection_id>/...`)
   con precedencia del evaluador exacto y sin guardar tokens en el paquete.
2. **Store durable**: `SessionStateStore` sobre `node:sqlite` con cadena de
   hashes por transición, para auditar qué pistas se retiraron y cuándo.
3. **Espaciamiento adaptativo**: sustituir `nextDue` por una programación
   SM-2/FSRS deliberada, siempre con el reloj inyectable y sin aleatoriedad.
4. **Pistas por criticidad**: escaleras decoradas con metadata (tipo de pista,
   costo, orden estable) y retirada ponderada por el historial real.
5. **Brecha agregada**: informes por etiquetas de tarjeta con intervalo de
   Wilson, análogos a los de `@chicken-dinner/evals`, conservando `unmeasured`
   como estado explícito.
6. **Transporte HTTP/MCP**: exponer `LearningSession` como herramientas sin
   filtrar `answer`, `accepted` ni la esperada del evaluador en logs.
7. **Suite de contract compartida**: ejecutar la misma `test/contract.ts`
   contra el adapter durable y el HTTP cuando existan, sin relajar aserciones.
