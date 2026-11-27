# @chicken-dinner/blob

Puerto `BlobStore` con cuatro adapters: memoria (fake), filesystem, S3-compatible (AWS S3, Tigris, Cloudflare R2) y Box.
Sin dependencias: solo `node:*` y `fetch`. TypeScript se ejecuta con el type stripping nativo de Node 24.

## Puerto

```ts
import type { BlobStore } from '@chicken-dinner/blob';

async function ejemplo(store: BlobStore) {
  // put acepta string, Uint8Array o ReadableStream
  const meta = await store.put('docs/nota.md', '# Hola', {
    contentType: 'text/markdown',
    metadata: { autor: 'ana' },
  });

  // get devuelve bytes; getStream devuelve un stream. Ambos aceptan rango HTTP inclusivo.
  const parcial = await store.get('docs/nota.md', { range: { start: 0, end: 3 } });
  console.log(new TextDecoder().decode(parcial.body)); // "# Ho"

  const { stream } = await store.getStream('docs/nota.md');

  // Condicionales: solo escribe si el ETag sigue siendo el mismo
  await store.put('docs/nota.md', 'v2', { ifMatch: meta.etag });
  // Solo crea si no existe
  await store.put('docs/nueva.md', 'x', { ifNoneMatch: '*' });

  // Listado por prefijo con delimitador y paginación por cursor
  let cursor: string | undefined;
  do {
    const page = await store.list({ prefix: 'docs/', delimiter: '/', limit: 100, cursor });
    for (const o of page.objects) console.log(o.key, o.size);
    console.log('carpetas', page.prefixes);
    cursor = page.nextCursor;
  } while (cursor !== undefined);

  await store.copy('docs/nota.md', 'archivo/nota.md');
  await store.delete('docs/nueva.md');
  console.log(await store.exists('docs/nueva.md')); // false
}
```

Errores tipados: `BlobError` con `code` en `not_found | precondition_failed | auth | network | invalid`.

```ts
import { isBlobError } from '@chicken-dinner/blob';
try {
  await store.get('no/existe');
} catch (e) {
  if (isBlobError(e) && e.code === 'not_found') { /* ... */ }
}
```

Las claves no pueden estar vacías, empezar por `/`, contener `.` o `..` como segmento, ni pasar de 1024 bytes.

## Adapters

### Memoria (fake)

```ts
import { createFakeBlobStore } from '@chicken-dinner/blob/testing';
const store = createFakeBlobStore({ now: () => new Date('2024-01-01T00:00:00Z') });
```

### Filesystem

```ts
import { createFsBlobStore } from '@chicken-dinner/blob';
const store = await createFsBlobStore({ root: './datos' });
```

Cada objeto es un archivo bajo `root`. La metadata va en `<clave>.meta.json`. Las escrituras van a `.tmp/` y se mueven con `rename`, con `fsync` previo. Las rutas que escapan de `root` se rechazan.

### S3-compatible

```ts
import { createS3BlobStore } from '@chicken-dinner/blob';

const store = createS3BlobStore({
  endpoint: 'https://fly.storage.tigris.dev', // o https://s3.us-east-1.amazonaws.com
  bucket: 'mi-bucket',
  region: 'auto',
  credentials: { accessKeyId: process.env.KEY!, secretAccessKey: process.env.SECRET! },
  addressing: 'path', // o 'virtual'
});

const url = await store.signUrl!('docs/nota.md', { expiresInSeconds: 300 });
```

La firma SigV4 está implementada en `src/sigv4.ts` con `node:crypto` y se verifica contra los vectores oficiales de AWS. El parser XML para ListObjectsV2 es propio (`src/xml.ts`). El transporte es inyectable mediante la opción `transport`.

### Box

```ts
import { createBoxBlobStore, SPRITES_GATEWAY_BASE } from '@chicken-dinner/blob';

// Directo con token
const store = createBoxBlobStore({
  auth: { kind: 'token', accessToken: process.env.BOX_TOKEN! },
  rootFolderId: '0',
});

// Por el gateway de connectors de Sprites: sin Authorization, el token nunca sale del gateway
const viaGateway = createBoxBlobStore({
  auth: { kind: 'gateway', connectionId: 'mi-conexion' },
});
```

Las claves se mapean a carpetas y archivos de Box. Los IDs de carpeta se cachean por ruta. `contentType` y la metadata de usuario se guardan como propiedades globales del archivo.

## Transporte inyectable

```ts
import { createS3BlobStore, type HttpTransport } from '@chicken-dinner/blob';
const transport: HttpTransport = async (req) => { /* ... */ return { status: 200, headers: {}, body: new Uint8Array() }; };
```

## Tests

```sh
node --test "packages/blob/test/**/*.test.ts"
node C:/Users/solan/Documents/Personal/Startup/agente-accion-de-gracias/toolchain/node_modules/typescript/bin/tsc -p packages/blob/tsconfig.json
```

La suite de contrato (`test/contract.ts`) la pasan los cuatro adapters. S3 y Box se prueban contra servidores falsos sobre `node:http` que verifican la firma y el protocolo.

## Limitaciones conocidas

- `node --test packages/blob/test/` no funciona en Node 24: `--test` no acepta directorios. Se usa el patrón glob.
- Box no implementa `copyObject` ni `signUrl`. Copy cae en lectura y reescritura, y no hay URLs prefirmadas.
- Box: el listado recorre el árbol por las carpetas que pueden contener el prefijo, así que es costoso en árboles grandes.
- S3 y Box comprueban las precondiciones en el cliente antes de escribir, no de forma atómica en el servidor. Solo S3 envía `If-Match` e `If-None-Match` al backend.
- La ruta de upload del gateway de Sprites para Box (`.../api/2.0`) es una suposición sin verificar en vivo.
