# @chicken-dinner/curated-memory

Memoria con dos velocidades: un log diario append-only que pierde relevancia con el tiempo y una memoria curada que solo cambia por promoción explícita. Los registros citan fuentes por sha1, se deprecan sin borrarse y pasan por puertas de entrada y salida inyectables. Cero dependencias: solo Node 24 y módulos `node:*`, ejecutado con type stripping nativo de TypeScript.

## Modelo

El **stream** es el log diario: entradas append-only con `id`, `fecha`, `texto` y `fuentes`. Crece siempre y su peso decay con el tiempo (`dailyLogWeight(entry, now, halfLifeDays?)`): sirve como materia prima, no como verdad. La **memoria curada** es lo que se decide conservar: `promote` convierte texto en un registro con esquema:

- `id`, `kind` (`hecho` o `juicio`), `statement`, `sources` (cada una con `id`, `sha1` y `label` opcional), `approvedBy`, `date`, `version`.
- `status`: `activa`, `reemplazada` o `deprecada`.
- `uses` y `hits` para medir uso y aciertos; `review` cuando el linaje obliga a revisar; `supersedes` y `deprecationReason` como metadatos históricos.

`replace(id, input)` y `deprecate(id, reason)` **nunca borran**: el registro original queda con estado `reemplazada` o `deprecada` y su historial intacto. El estado se lee con `list(options?)`, `get(id)` y `recall(query, options?)`; el estado completo se observa con `state()`. La salida (`renderMarkdown(options?)`) es markdown legible por personas.

## Uso rápido

```ts
import { createCuratedMemory } from '@chicken-dinner/curated-memory';
import { createMemoryStorage } from '@chicken-dinner/curated-memory/testing';

const sha1 = 'da39a3ee5e6b4b0d3255bfef95601890afd80709';
const memory = createCuratedMemory({ storage: createMemoryStorage() });

// El stream crece sin decidir nada todavía.
await memory.appendDailyLog({
  text: 'Revisé los connectors: el gateway inyecta credenciales.',
  sources: [{ id: 'sprites-docs', sha1 }],
});

// La promoción es el único modo de añadir verdades curadas.
const record = await memory.promote({
  kind: 'hecho',
  statement: 'El gateway de Sprites no requiere cabecera Authorization.',
  sources: [{ id: 'sprites-docs', sha1, label: 'docs de connectors' }],
  approvedBy: 'ana',
});

await memory.recordUse(record.id, 'acierto');
console.log(memory.renderMarkdown());
```

`appendDailyLog({ text, sources? })`, `dailyLog()`, `promote(...)`, `replace(...)`, `deprecate(...)`, `recordUse(id, 'acierto' | 'fallo')`, `clearReview(id)`, `list(options?)`, `get(id)`, `recall(query, options?)`, `checkLineage(observed)`, `markForReview(report)`, `renderMarkdown(options?)` y `state()` forman la fachada. `createCuratedMemory({ storage, now?, idGenerator?, entryGate?, exitGate? })` admite reloj y generador de ids inyectables; el storage puede implementarse con `createMemoryStorage(initial?)` o `createAtomicFileStorage({ path })`.

## Puertas

Dos interfaces inyectables: `EntryGate` decide si una promoción o reemplazo entra; `ExitGate` decide si un registro puede salir (por ejemplo, al responder un `recall`). Ambas reciben `{ record (o entrada), now }` y devuelven `{ ok: true }` o `{ ok: false, reason }`.

```ts
import {
  createCuratedMemory,
  requireEvidenceEntryGate,
  requireCitationExitGate,
} from '@chicken-dinner/curated-memory';

const memory = createCuratedMemory({
  storage,
  entryGate: requireEvidenceEntryGate({ minSources: 1, requireApprover: true }),
  exitGate: requireCitationExitGate({ requireActive: true, blockOnReview: true, minSources: 1 }),
});
```

`DEFAULT_ENTRY_GATE` y `DEFAULT_EXIT_GATE` son las puertas por omisión. Un error de una API **nunca** se trata como un "no" de la puerta ni como una lista vacía: los fallos se propagan con su código (`gate_denied` solo significa que la puerta denegó explícitamente, `transport`/`remote` que la comunicación falló). Callar ante un error y devolver `[]` convertiría una indisponibilidad en una respuesta aparentemente válida.

## Linaje

Cada fuente se identifica por su sha1. Si el sha1 observado cambia, solo entran en revisión los registros que citan esa fuente; los demás no se tocan.

```ts
const report = memory.checkLineage([{ id: 'sprites-docs', sha1: 'nuevo-sha1-aquí' }]);
console.log(report);

await memory.markForReview(report);
// Más tarde, tras revisar manualmente:
await memory.clearReview('id-del-registro');
```

La lógica pura está expuesta como `analyzeLineage(records, observed, now)`, `applyLineage(state, report)` y `clearReview(state, id)` para quien gestione el estado por su cuenta. La marca (`review`) no elimina ni desactiva el registro: bloquea su salida si la puerta de salida usa `blockOnReview: true`, y su `reason`, `since` y `details` quedan trazables en el markdown.

## Almacenamiento

`MemoryStorage` es un puerto con `load()` y `save(state)`. La implementación de memoria (`createMemoryStorage(initial?)`, en `@chicken-dinner/curated-memory/testing`) es síncrona en la práctica y sirve para tests. La de archivo (`createAtomicFileStorage({ path })`) persiste el estado como JSON:

```ts
import { createAtomicFileStorage } from '@chicken-dinner/curated-memory';

const storage = createAtomicFileStorage({ path: './data/curated-memory.json' });
```

La escritura es atómica: se escribe en un archivo temporal del mismo directorio, se hace `fsync` del contenido, se renombra sobre el destino y se hace `fsync` del directorio cuando el sistema lo permite. En Windows `rename` no sobrescribe un destino existente, así que se mueve el destino a un backup, se renombra el temporal y se elimina el backup; si algo falla, se restaura. El temporal se crea con permisos restrictivos (modo `0600`, su "temperatura") y se limpia ante cualquier error. Un archivo corrupto se rechaza con `corrupt`, nunca se sobrescribe silenciosamente.

## Fuentes y transporte

Las fuentes se resuelven con un transporte HTTP inyectable. `SourceAuth` es `{ kind: 'gateway', provider, connectionId }` o `{ kind: 'token-local', baseUrl, token }`.

```ts
import {
  gatewayUrl,
  buildSourceRequest,
  fetchTransport,
  fetchSource,
  sha1Hex,
  type SourceAuth,
} from '@chicken-dinner/curated-memory';

// Gateway de Sprites: sin cabecera Authorization, el token vive en el connector.
const gateway: SourceAuth = { kind: 'gateway', provider: 'box', connectionId: 'mi-conexion' };
const path = '/api/2.0/folders/0/items';
const url = gatewayUrl('box', 'mi-conexion', path);
const request = buildSourceRequest({ auth: gateway, path, transport: fetchTransport });
const bytes = await fetchSource({ id: 'box-doc', path, auth: gateway, transport: fetchTransport });
const sha1 = sha1Hex(bytes);

// Directo con token SOLO local: hace falta autorizarlo explícitamente.
const local: SourceAuth = { kind: 'token-local', baseUrl: 'http://127.0.0.1:8787', token: process.env.LOCAL_TOKEN! };
const localBytes = await fetchSource({ id: 'local-doc', path: '/doc', auth: local, allowLocalToken: true });
```

Sin `allowLocalToken: true` el modo `token-local` se rechaza: un token pensado para un servicio local no debe enviarse a un host arbitrario. Por el gateway no se envía `Authorization`; las credenciales quedan en el connector de Sprites. `sha1Hex(bytes)` calcula el hash que se guarda en cada `SourceRef`.

## Errores

`CuratedMemoryError` lleva un `code` estable y un `status` opcional. Se distingue con `isCuratedMemoryError(error, code?)` sin depender del texto del mensaje.

```ts
import { isCuratedMemoryError } from '@chicken-dinner/curated-memory';

try {
  memory.get('id-inexistente');
} catch (error) {
  if (isCuratedMemoryError(error, 'not_found')) {
    console.log('no existe');
  } else {
    throw error;
  }
}
```

Códigos: `invalid_record` (datos con esquema inválido), `invalid_option` (opción de llamada inválida), `gate_denied` (puerta denegó), `not_found` (id inexistente), `conflict` (estado cambiado), `corrupt` (estado persistido ilegible), `unsupported` (operación no soportada), `transport` (fallo de red/local) y `remote` (respuesta remota de error).

## Tests

```sh
node --test "packages/curated-memory/test/**/*.test.ts"
node C:/Users/solan/Documents/Personal/Startup/agente-accion-de-gracias/toolchain/node_modules/typescript/bin/tsc -p packages/curated-memory/tsconfig.json
```

La suite de contrato se ejecuta contra el storage de memoria y contra el de archivo. Las fuentes HTTP se prueban con servidores falsos levantados con `node:http` en el mismo proceso: no se hace red real ni se contacta a proveedores externos.

## Supuestos no verificados contra la API real

- El gateway de Sprites y el formato de sus connectors se han verificado solo contra documentación, no en vivo: https://docs.fly.io/sprites/concepts/connectors y https://fly.io/connectors.
- El formato exacto del cuerpo de errores del provider no se prueba; solo se comprueba la clasificación en `transport`/`remote` con respuestas falsas, no un contrato real de error.
- La escritura atómica con rename y backup se ha pensado para Windows local; no está verificada en sistemas de archivos en red, SMB/NFS ni en unidades con semántica de rename distinta: https://nodejs.org/api/fs.html.
- La relevancia del decay del log diario es una heurística, no un resultado validado empíricamente: https://fly.io/blog/context-engineering-is-just-writing-things-down/.
- `sha1Hex` usa la definición estándar de SHA-1 sobre bytes; no se ha contrastado con la codificación concreta que cada fuente remota denomina "sha1": https://nodejs.org/api/crypto.html.
- La forma exacta del valor devuelto por `promote`, `checkLineage` y `recall` se asume en los ejemplos; el contrato formal es la firma pública listada arriba.

## Trabajo pendiente para el bulk

La base ya cumple el contrato: fachada, esquema y estados, puertas inyectables, linaje, storages de memoria y archivo atómico, transporte HTTP y suite de pruebas. Ampliaciones previstas:

- `recall` híbrido BM25/vector con peso 70/30 y rerank diverso sobre SQLite local (`node:sqlite`), manteniendo la interfaz actual.
- Checkpointing de la memoria para recuperar el estado tras interrupciones sin depender de un único archivo.
- Adapters de fuentes a Box y Pinecone sobre el mismo puerto de transporte inyectable.
- UI de revisión humana para las marcas de linaje, con aprobación explícita antes de `clearReview`.
- Métricas de aciertos con intervalo de confianza Wilson en lugar del cociente crudo `hits / uses`.
