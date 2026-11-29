# @chicken-dinner/box

Cliente de Box sin dependencias de runtime: solo Node 24 y módulos `node:*`. Se ejecuta con el type stripping nativo de Node (sintaxis borrable, imports con extensión `.ts`). Cuba carpetas recursivas y paginadas, información de archivo con `sha1`, descarga, versiones, metadatos, búsqueda y subida de archivos **nuevos y fechados**, con una guardia que impide sobrescribir.

Documentación oficial consultada antes de escribir el cliente:

- https://developer.box.com/reference/ (carpetas, archivos, búsqueda, metadatos, versiones)
- https://developer.box.com/reference/post-files-content/ (multipart: `attributes` antes que `file`)
- https://developer.box.com/reference/post-files-id-content (endpoint de nueva versión, bloqueado)
- https://developer.box.com/guides/api-calls/types-and-formats (fechas RFC 3339)
- https://developer.box.com/guides/downloads/file (la descarga redirige a `dl.boxcloud.com`)
- https://developer.box.com/guides/getting-started/free-developer-plan (1 versión, sin historial)
- https://developer.box.com/guides/api-calls/permissions-and-errors/common-errors/ (sobre errores)
- https://docs.fly.io/sprites/concepts/connectors (gateway de Sprites)

## Guardia anti-sobrescritura

`guardRequest(method, url)` se llama al inicio de **toda** petición del cliente, antes del transporte:

- Bloquea `DELETE` en cualquier ruta.
- Bloquea `POST`/`PUT` (y cualquier método que no sea lectura) a `/files/{id}/content`.
- Permite `GET /files/{id}/content` (descarga) y `POST /files/content` (archivo nuevo).
- Lanza `BoxForbiddenWrite` (`code === 'forbidden_write'`), con el método y la **ruta** — nunca la URL completa ni credenciales.

Motivo: en el plan gratis de desarrollador Box conserva **1 versión** y no ofrece historial de versiones. Sobrescribir un archivo crea una versión nueva y descarta irrecuperablemente el contenido anterior, así que equivale a borrarlo. El cliente no expone ni `delete` ni "subir nueva versión": solo `uploadNewFile`.

```ts
import { guardRequest, isBoxForbiddenWrite } from '@chicken-dinner/box';

try {
  guardRequest('POST', 'https://upload.box.com/api/2.0/files/123/content');
} catch (error) {
  if (isBoxForbiddenWrite(error)) console.log(error.method, error.path);
}
```

## Uso rápido

```ts
import { createBoxClient } from '@chicken-dinner/box';

// Modo gateway de Sprites: sin token en el Sprite. Nunca hay llaves en el código.
const box = createBoxClient({ auth: { kind: 'gateway', connectionId: 'box-prod' } });

// Modo directo: SOLO local/desarrollo. El token debe venir de una variable de entorno.
// const box = createBoxClient({ auth: { kind: 'token', accessToken: process.env.BOX_TOKEN! } });
```

### Carpetas: paginación y recorrido recursivo

```ts
// Una página de hijos directos (marker-based, `usemarker=1`, máx. 1000 por página).
const page = await box.listFolderPage({ folderId: '0', limit: 500 });
const next = await box.listFolderPage({ folderId: '0', limit: 500, marker: page.nextMarker ?? undefined });

// Recorrido completo: recorre las carpetas con paginación por debajo y
// devuelve archivos, carpetas y links con su ruta relativa.
for await (const item of box.walkFolder({ rootFolderId: '0', pageSize: 1000 })) {
  console.log(item.type, item.path, item.sha1 ?? '');
}

// Solo hijos directos, sin carpetas en el resultado (pero se siguen recorriendo).
for await (const item of box.walkFolder({ maxDepth: 1, includeFolders: false })) {
  console.log(item.path);
}
```

### Archivo: info con sha1, descarga, versiones, metadatos y búsqueda

```ts
const info = await box.getFileInfo('12345');
console.log(info.name, info.sha1, info.size, info.contentCreatedAt);

const { bytes, contentType } = await box.downloadFile(info.id, { version: 'v2' });

const versions = await box.listVersions(info.id, { limit: 100, offset: 0 });
for (const version of versions.entries) console.log(version.versionNumber, version.sha1);

const instances = await box.listMetadata(info.id);
const instance = await box.getMetadata(info.id, 'global', 'properties'); // null si no existe

const found = await box.search({
  query: 'informe',
  ancestorFolderIds: ['0'],
  type: 'file',
  contentTypes: ['name'],
  limit: 200,
});
for (const hit of found.entries) console.log(hit.path, hit.sha1);
```

### Subir un archivo NUEVO y fechado

```ts
const uploaded = await box.uploadNewFile({
  name: 'acta-2023.txt',
  parentId: '12345',
  bytes: new TextEncoder().encode('contenido'),
  contentCreatedAt: new Date('2023-06-07T08:09:10Z'),       // se normaliza a RFC 3339 / UTC
  contentModifiedAt: '2023-06-07T08:09:10Z',                 // string RFC 3339; se normaliza a UTC
});
console.log(uploaded.id, uploaded.sha1, uploaded.contentCreatedAt);
```

El cuerpo es `multipart/form-data` con la parte `attributes` (JSON: `name`, `parent.id`, `content_created_at`, `content_modified_at`) **antes** de la parte `file`. Si el nombre ya existe en la carpeta, Box responde `409 item_name_in_use`: el cliente lanza `BoxHttpError`, no intenta una nueva versión.

## Errores

- `BoxError`: base, con `code` (`invalid_option`, `transport`, `aborted`, `http`, `unexpected_response`, `forbidden_write`), `status`, `apiCode` y `requestId` cuando aplica.
- `BoxHttpError`: respuesta no 2xx de Box. `apiCode` sale del sobre de error de Box (`code`).
- `BoxForbiddenWrite`: intento de borrar o sobrescribir.
- Los mensajes no incluyen tokens, cuerpos de petición ni URLs completas. Solo el host en errores de red.
- **Un error de la API nunca se trata como "no" ni como lista vacía.** Solo un `200` con `entries: []` produce una lista vacía. La única excepción documentada es `404 instance_not_found` en `getMetadata`, que devuelve `null`; cualquier otro 404 se lanza.

## Arquitectura

```
src/
  errors.ts     errores tipados (BoxError, BoxHttpError, BoxForbiddenWrite)
  guard.ts      guardRequest: bloquea DELETE y /files/{id}/content
  transport.ts  HttpTransport inyectable, fetchTransport, resolveBases (token/gateway)
  types.ts      contrato público del cliente y de los resultados paginados
  client.ts     createBoxClient: todas las operaciones; buildMultipart
  index.ts      API pública
  testing.ts    servidor falso node:http, transportes de prueba (export "./testing")
test/
  contract.ts   suite de contrato compartida por token y gateway
  *.test.ts     guardia, transporte y contrato end-to-end contra el servidor falso
```

No hay dependencias de otros paquetes del monorepo. En modo gateway las rutas quedan `https://api.sprites.dev/v1/gateway/box/<connection_id>/2.0/...` y `.../api/2.0/files/content`, sin cabecera `Authorization`; en modo token se usan `https://api.box.com/2.0` y `https://upload.box.com/api/2.0` con `Authorization: Bearer`.

## Pruebas

```
node toolchain/node_modules/typescript/bin/tsc -p packages/box/tsconfig.json
node --test "packages/box/test/**/*.test.ts"
```

No se hace red real: el servidor falso escucha en `127.0.0.1` y reproduce las rutas y los formatos documentados. Comprueba también que ninguna petición registrada habría violado la guardia y que en gateway no se envía `Authorization`.

## Supuestos no verificados contra la API real

- **Prefijos del gateway para Box (verificado el 28 nov 2026).** La API va por `<conector>/2.0`: `GET /2.0/folders/0` responde 200. Las subidas van por `<conector>/upload/files/content`, según el `usage_snippet` del conector, y `/folders/0` sin `/2.0` responde 403. Falta todavía una subida real. `packages/blob/src/adapter-box.ts` sigue usando `/api/2.0` para subir por gateway y tiene el mismo error; ese paquete está fuera del recorrido de Standing.
- **Redacción del plan gratis.** La página oficial afirma "10 GB, 250 MB por archivo, 1 versión" y que el historial de versiones es de pago, pero no dice literalmente "sobrescribir borra". La equiparación sobreescritura ≈ borrado es una inferencia de esas afirmaciones y de la nota "Versions are only tracked by Box users with premium accounts".
- **Descarga.** `fetch` sigue redirecciones por defecto, así que el cliente espera bytes en un `200`. Box documenta un `302` a `dl.boxcloud.com` (URL de caducidad corta) y un `202` con `Retry-After` si el archivo aún no está listo; este último se surfaea como `BoxHttpError`, sin reintento automático.
- **Metadatos.** La referencia documenta `404 instance_not_found` cuando la plantilla no está aplicada. Que `GET /files/{id}/metadata` devuelva `entries: []` cuando no hay ninguna instancia es una inferencia razonable, no una frase literal de la documentación. La respuesta de una instancia se documenta como `201` (inusual para GET) y el cliente acepta cualquier 2xx.
- **Versiones.** El endpoint no lista explícitamente 401/404 en su tabla, y Box solo registra versiones en cuentas premium. El cliente parsea `version_number` como texto (coincide con `FileVersion--Full`).
- **Paginación de carpetas.** `/folders/{id}/items` no tiene parámetro `recursive`: la recursión es del lado cliente. Se usa `usemarker=1`; la raíz no admite `sort` con marker. Los `next_marker` son opacos para Box; el servidor falso usa marcadores numéricos porque reproduce el contrato, no la implementación real.
- **Búsqueda.** `ancestor_folder_ids` incluye subfolders según la documentación. `limit` máximo 200 y `offset` máximo 10000 se validan en cliente.
- **`sha1`.** Se pide explícitamente con `fields`, pero el esquema de Box lo marca como opcional: `BoxFileInfo.sha1` es `string | null` y el cliente no finge un valor cuando falta.

## Trabajo pendiente

- Reintento de descargas ante `202 Retry-After`, con límite y `AbortSignal`.
- Escritura de metadatos (crear/actualizar instancias) siguiendo el mismo guardia de política; hoy el módulo es solo de lectura de metadatos.
- Subida por partes (chunked upload) para archivos grandes; fuera del alcance del plan gratis (250 MB por archivo).
- Verificar una subida real por `/upload/files/content` y el comportamiento real de overwrite con el conector Box.
