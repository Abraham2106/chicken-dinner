# @chicken-dinner/temporal-facts

Hechos con **fecha y fuente**, reconstrucción de **qué se creía en un instante** sin tocar el presente y **diff semanal** entre dos cortes. Cero dependencias: solo Node 24 con módulos `node:*` y type stripping nativo de TypeScript.

## Modelo

Un hecho (`Fact`) lleva dos ejes de tiempo independientes:

- `recordedAt`: cuándo el agente **conoció** el hecho. Es lo que determina el corte de creencia (`asOf`).
- `validFrom` / `validUntil`: cuándo el hecho es **cierto en el mundo** (intervalo semiabierto `[validFrom, validUntil)`). Es lo que determina el instante del mundo (`at`).

Cada hecho cita al menos una `SourceCitation` (`id` y `label` obligatorios, `url` y `sha1` opcionales), declara `confidence` entre 0 y 1, `subject`, `statement`, `status` (`vigente`, `reemplazado`, `deprecado`) y `version`.

`supersede(id, ...)` y `deprecate(id, reason)` **nunca borran**: la versión que se creía se guarda en `history` con su `endedAt` exacto y la entrada actual queda como reemplazada o deprecada. Por eso `asOf` puede devolver la redacción antigua, no la nueva: es una reconstrucción real de la creencia, no un filtro sobre el estado presente. `deprecate` cierra la creencia en el mismo instante en que se deprecó; `supersede` abre la nueva creencia en el instante del reemplazo.

Todas las consultas devuelven copias y ninguna escribe: `asOf`, `believedAMonthAgo`, `diff` y `weeklyDiff` son puras desde el punto de vista del storage.

## Uso rápido

```ts
import { createFakeFactStore } from '@chicken-dinner/temporal-facts/testing';

const { store, clock } = createFakeFactStore({ startIso: '2026-11-01T00:00:00.000Z' });

await store.assertFact({
  subject: 'cena del viernes',
  statement: 'La cena es pollo',
  sources: [{ id: 'bitacora-1', label: 'bitácora del agente', sha1: 'a'.repeat(40) }],
  confidence: 0.8,
  validFrom: clock.now(),
});

clock.advance(7 * 24 * 60 * 60 * 1000);
await store.supersede('fact-id-anterior', {
  subject: 'cena del viernes',
  statement: 'La cena es pescado',
  sources: [{ id: 'bitacora-2', label: 'bitácora del agente' }],
  confidence: 0.95,
  validFrom: clock.now(),
});

// Qué se creía hace un mes: solo lo conocido antes del corte.
await store.believedAMonthAgo();

// Qué cambió en la última semana: altas, bajas y cambios.
const diff = await store.weeklyDiff();
console.log(diff.added, diff.removed, diff.changed);
```

> En el ejemplo, `fact-id-anterior` debe sustituirse por el `id` devuelto por `assertFact`; el store no adivina identificadores.

## API

`createFactStore({ storage, clock?, idGenerator? })` construye la fachada del puerto `FactStore`:

| Método | Qué hace |
|---|---|
| `assertFact(input)` | Crea un hecho con `recordedAt = clock.now()`; valida fuente, fechas y confianza. |
| `supersede(id, input)` | Cierra `id` y abre un hecho nuevo con el mismo `subject`. |
| `deprecate(id, reason)` | Depreca sin borrar; guarda la versión anterior en `history`. |
| `get(id)` | Devuelve la última versión; si no existe, lanza `not_found`. |
| `list(options?)` | Lista versiones actuales; filtros `subject`, `status` y `activeOnly`. |
| `asOf({ asOf, at?, subject? })` | Reconstruye la creencia en `asOf` sobre el mundo en `at` (por defecto `asOf`). |
| `diff(from, to, options?)` | Altas, bajas y cambios entre dos cortes; opciones `atFrom`, `atTo`, `subject`. |
| `weeklyDiff(anchor?)` | `diff(anchor - 7 días, anchor)`; `anchor` por defecto es `clock.now()`. |
| `believedAMonthAgo(anchor?)` | `asOf` con corte 30 días antes de `anchor`. |
| `state()` | Estado persistido completo (actual + historial), como copia. |

Reglas de los cortes: `recordedAt <= asOf` para conocerlo; `endedAt > asOf` para seguir creyéndolo; `validFrom <= at < validUntil` para que sea cierto en el mundo. En el instante exacto de una transición, la versión cerrada ya no se cree y la nueva sí.

`FactDiff` contiene `added` (ids nuevos), `removed` (ids que dejaron de creerse) y `changed`. Un `supersede` se reporta como baja del id antiguo, alta del id nuevo **y** cambio de contenido del mismo asunto (`statement`, `fuentes`, `confianza`, `validFrom`/`validUntil`). `changedFields` y `contentChanges` permiten inspeccionar esos cambios.

## Errores

`TemporalFactsError` con `code` estable: `invalid_fact`, `invalid_query`, `invalid_option`, `not_found`, `conflict`, `corrupt`, `transport`. Un fallo de API nunca se disfraza de "no" ni de lista vacía: `get` y las mutaciones lanzan errores tipados; una lista vacía en `list`/`asOf`/`diff` significa que realmente no hay hechos en ese corte.

## Persistencia y concurrencia

- `createMemoryStorage(initial?)`: storage de referencia, sin I/O.
- `createAtomicFileStorage({ path })`: JSON en disco con `fsync`, archivo temporal con nombre único, backup y `rename`; tolera sistemas donde no se puede hacer `fsync` de directorios (Windows). Escribe y lee bajo una cola.
- `FactStorage.lockKey` opcional: dos stores sobre el mismo storage (o dos adaptadores de archivo apuntando a la misma ruta) comparten un bloqueo `load → mutar → save`, de modo que 30 escrituras concurrentes no pierden ninguna.
- `src/testing.ts` aporta `createManualClock()` (invocable, con `advance` y `set`) y `createFakeFactStore()` (motor real sobre memoria, no un stub).

## Verificación

```bash
node C:/Users/solan/Documents/Personal/Startup/agente-accion-de-gracias/toolchain/node_modules/typescript/bin/tsc -p packages/temporal-facts/tsconfig.json
node --test packages/temporal-facts/test/
```

`test/contract.ts` ejecuta la misma suite para memoria y archivo atómico. `test/package.json` (`main: index.ts`) permite `node --test <directorio>` en Node 24 sin duplicar suites ni saltarse casos.

## Límites conocidos

- Un "mes" son 30 días UTC; no se usan meses calendario.
- El intervalo de validez es semisabierto; un hecho con `validUntil == at` ya no cuenta.
- `history` crece con cada reemplazo/deprecación: no hay compactación ni TTL todavía.
- La exactitud de `asOf` depende de que el reloj inyectado sea monótono en el agente; el módulo no corrige relojes que viajan hacia atrás.
- Las fuentes se citan, pero no se verifican contra la red: este paquete no tiene transporte HTTP.

## Trabajo pendiente para el bulk

- Adapter `node:sqlite` con índice por `subject`, `validFrom` y `recordedAt`, y consultas as-of en SQL sin cargar todo el estado.
- Compactación controlada del historial (por ejemplo, conservar una versión por semana) con política inyectable y auditoría de lo descartado.
- Diff enriquecido a nivel de asunto (sin id nuevo) con clasificación automática de cambios menores de redacción.
- Import/export NDJSON del estado y del historial para checkpoints y migración entre Sprites.
- Proyecciones materializadas por día/semana para acelerar "qué creía hace un mes" en grandes historiales.
- Verificación de fuentes mediante un puerto de transporte inyectable (Box, gateway de Sprites), sin añadir dependencias.
