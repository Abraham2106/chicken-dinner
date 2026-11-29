# @chicken-dinner/pinecone

Índice idempotente, namespaces, embeddings integrados, búsqueda híbrida (densa + sparse), rerank y metadatos de procedencia sobre la API de Pinecone. Cero dependencias: solo `node:*` y `fetch`. TypeScript con type stripping nativo de Node 24. El mismo puerto `PineconeClient` lo implementan el adapter HTTP y los tests contra un servidor `node:http` falso.

Documentación oficial consultada (API `2026-07`):

- https://docs.pinecone.io/reference/api/2026-07/control-plane/create_index
- https://docs.pinecone.io/reference/api/2026-07/control-plane/describe_index
- https://docs.pinecone.io/reference/api/2026-07/control-plane/list_indexes
- https://docs.pinecone.io/reference/api/2026-07/data-plane/upsert_documents
- https://docs.pinecone.io/reference/api/2026-07/data-plane/search_documents
- https://docs.pinecone.io/reference/api/2026-07/data-plane/fetch_documents
- https://docs.pinecone.io/reference/api/2026-07/data-plane/listnamespaces
- https://docs.pinecone.io/reference/api/2026-07/inference/generate-vectors
- https://docs.pinecone.io/reference/api/2026-07/inference/rerank-results
- https://docs.pinecone.io/guides/search/hybrid-search
- https://docs.pinecone.io/guides/search/reciprocal-rank-fusion
- https://docs.fly.io/sprites/concepts/connectors

## Cliente

Dos modos de transporte. La llave nunca va en la URL, en logs ni en mensajes de error; en modo gateway el Sprite **no envía** `Authorization` ni `Api-Key`.

```ts
import { createPineconeClient } from '@chicken-dinner/pinecone';

// Directo: solo desarrollo local. La llave se inyecta, nunca se hardcodea.
const local = createPineconeClient({
  auth: { kind: 'token', token: process.env.PINECONE_API_KEY! },
});

// Sprites: el gateway adjunta la credencial guardada en la organización.
const enSprite = createPineconeClient({
  auth: { kind: 'gateway', connectionId: process.env.SPRITES_CONNECTION_ID! },
});
```

La cabecera `X-Pinecone-Api-Version` se fija en `2026-07` y se puede cambiar con `apiVersion`. Opciones del cliente: `transport`, `indexName`, `defaultNamespace`, `denseModel`, `sparseModel`, `embedModel`, `rerankModel`, `indexHost`, `readinessAttempts`, `readinessDelayMs`, `maxBatch` y `sleep`.

## Índice idempotente

`ensureIndex` describe el índice; si no existe lo crea; si ya existe y el schema no coincide, lanza `schema_mismatch` (no reutiliza un índice incompatible). Tras la creación sondea `describe_index` hasta `status.ready === true`. Un `409 ALREADY_EXISTS` durante la carrera de creación se resuelve describiendo de nuevo.

```ts
import { createPineconeClient } from '@chicken-dinner/pinecone';

const client = createPineconeClient({ auth: { kind: 'gateway', connectionId: 'conn_pinecone' } });
const index = await client.ensureIndex({ name: 'chicken-dinner-memory' });
console.log(index.host, index.ready);
```

El schema creado declara un campo `content` de tipo `string` con `embed` (denso, `llama-text-embed-v2`) y `sparse_embed` (`pinecone-sparse-english-v0`) más `full_text_search`. Pinecone genera los vectores al hacer upsert del texto: son **embeddings integrados del proveedor**, no calculados en cliente.

## Namespaces y procedencia

Cada documento lleva obligatoriamente cinco campos de procedencia: `file`, `sha1` (40 hex minúsculas), `runId`, `model` y `permission`. Se guardan como metadatos `prov_*`; una lectura con metadatos incompletos lanza `PineconeError('provenance')`.

```ts
import {
  createPineconeClient,
  permissionFilter,
  provenanceDocumentId,
  sha1Hex,
} from '@chicken-dinner/pinecone';

const client = createPineconeClient({ auth: { kind: 'gateway', connectionId: 'conn_pinecone' } });
await client.ensureIndex({ name: 'chicken-dinner-memory' });

const text = 'Las decisiones se registran con su fuente.';
await client.upsert([{
  id: provenanceDocumentId('docs/decisiones.md', text),
  text,
  provenance: {
    file: 'docs/decisiones.md',
    sha1: sha1Hex(text),
    runId: 'run-42',
    model: 'claude-test',
    permission: 'lector',
  },
  metadata: { year: 2026 },
}], { namespace: 'tenant-a' });

const filtro = permissionFilter('lector'); // { prov_permission: { $eq: 'lector' } }
```

`upsert` divide automáticamente en lotes de 96 documentos (límite documentado para índices que integran embeddings). El mismo `id` en namespaces distintos no colisiona. `listNamespaces` sigue paginación y `deleteNamespace` borra un namespace de forma irreversible.

## Búsqueda híbrida y rerank

La Documents API permite **una sola cláusula vectorial por petición**. Por eso la búsqueda híbrida lanza dos búsquedas (densa con `embed` y sparse con `sparse_embed`) y funde las posiciones con RRF (`k=60`) en cliente, como recomienda la guía oficial. Si una de las dos falla, falla la búsqueda completa: nunca se devuelve la otra señal como resultado parcial.

```ts
const result = await client.search('¿cómo se registran las decisiones?', {
  namespace: 'tenant-a',
  mode: 'hybrid',       // 'dense' | 'sparse' | 'hybrid' (por defecto)
  topK: 10,
  fetchK: 50,           // profundidad de cada ranking antes de fusionar
  filter: permissionFilter('lector'),
  rerank: { enabled: true }, // usa POST /rerank del proveedor
});

for (const hit of result.hits) {
  console.log(hit.id, hit.score, hit.relevanceScore, hit.provenance.file, hit.provenance.sha1);
}
console.log(result.usage.dense, result.usage.sparse, result.usage.rerank);
```

`mode: 'dense'` y `mode: 'sparse'` hacen una sola petición y devuelven el score de la API en `signals`. En modo híbrido, `score` es la puntuación RRF y `ranks` guarda la posición en cada ranking. El rerank usa `rank_fields: ['text']` sobre los documentos candidatos y reordena por `relevanceScore`.

La API de inference también está expuesta directamente:

```ts
const embedded = await client.embed(['texto uno', 'texto dos'], { inputType: 'passage' });
console.log(embedded.vectors[0]?.values, embedded.usage.totalTokens);
```

## Errores tipados

`PineconeError` expone `code`, `status`, `apiCode` (el `error.code` de Pinecone) y `plane` (`control`, `data`, `inference`). Códigos estables: `invalid_input`, `invalid_option`, `auth`, `not_found`, `already_exists`, `schema_mismatch`, `index_not_ready`, `rate_limited`, `timeout`, `aborted`, `transport`, `parse`, `provenance`, `api`.

```ts
import { isPineconeError, type PineconeClient } from '@chicken-dinner/pinecone';

async function ejemplo(client: PineconeClient): Promise<void> {
  try {
    await client.describeIndex('no-existe');
  } catch (error) {
    if (isPineconeError(error, 'not_found')) return;
    throw error;
  }
}
```

Un error de la API **nunca** se convierte en `false`, `[]` ni en una respuesta vacía. Los mensajes no contienen llaves, URLs completas ni cuerpos crudos.

## Transporte inyectable y servidor falso

`HttpTransport` es `(request: HttpRequest) => Promise<HttpResponse>`; el transporte por defecto es `fetchTransport()`. `@chicken-dinner/pinecone/testing` exporta `startFakePinecone` (node:http, puerto efímero en `127.0.0.1`), `startFakeHttp`, `clientOptionsFor`, `FAKE_TOKEN` y registradores de peticiones. Las pruebas ejercitan fetch real contra loopback; no hay red externa ni llaves reales.

```ts
import { createPineconeClient } from '@chicken-dinner/pinecone';
import { clientOptionsFor, startFakePinecone } from '@chicken-dinner/pinecone/testing';

const fake = await startFakePinecone();
const client = createPineconeClient(clientOptionsFor(fake, 'gateway'));
await client.ensureIndex({ name: 'test-index' });
await fake.close();
```

## Tests

```sh
node --test packages/pinecone/test/
node toolchain/node_modules/typescript/bin/tsc -p packages/pinecone/tsconfig.json
```

`test/contract.ts` define la suite de contrato; se ejecuta igual contra el modo directo y contra el gateway. `test/package.json` + `test/index.ts` son la entrada del directorio en Node 24; no duplican ninguna aserción.

## Trabajo pendiente para el bulk

- Concurrencia controlada de upserts y búsquedas con límite de velocidad compartido y ledger de uso/costo por `run_id`.
- Reintentos selectivos de operaciones **sin embedding** (los reintentos que embedan texto se facturan de nuevo, según la documentación).
- Borrado por filtro, actualización parcial de documentos, backups/restores y namespace aliases.
- Ponderación configurable de señales en RRF y fusión con full-text (`text`/`query_string`) como tercera señal.
- Adaptador de integración con `curated-memory`/`provenance` para promover memorias curadas con tarjeta de procedencia completa.
- Prueba de humo contra un índice real con un connector de Sprites (requiere acción humana en el dashboard).

## Supuestos no verificados contra la API real

- **Verificado en vivo (28 nov 2026):** el plano de control va en la raíz del conector (`<conector>/indexes`) y la data plane por nombre de índice (`<conector>/indexes/<nombre>/...`). Las rutas `/control`, `/inference` y `/data/<host>` responden 403. El modo gateway exige el nombre del índice (`indexName`, o `ensureIndex`/`useIndex`).
- **Sin verificar todavía:** que el conector acepte `/embed`, `/rerank` en la raíz y las rutas `namespaces/<ns>/documents/{upsert,search,fetch}` de la API 2026-07. El snippet del conector solo muestra `/indexes` y `/indexes/<nombre>/vectors/fetch`.
- La versión se fija en `2026-07`; no se hace negociación automática de versiones.
- El servidor falso calcula relevancia con solapamiento de tokens e IDF simplificado: valida el protocolo, no la calidad del ranking de Pinecone.
- Se asume `rank_fields: ['text']` para el rerank porque los documentos enviados al inference endpoint llevan un campo `text` con el contenido.
- `MAX_EMBED_BATCH = 96` y los límites de longitud son los documentados; el servidor falso no los aplica todos, pero el cliente sí valida los que le competen.

Fuentes citadas en las cabeceras de `src/client.ts`, `src/request.ts`, `src/inference.ts`, `src/types.ts` y `src/testing.ts`.
