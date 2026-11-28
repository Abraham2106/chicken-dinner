# @chicken-dinner/sprite-rebuild

Reconstruir un Sprite desde git + Box + Pinecone, y hacer una prueba de vida de conectores con reporte JSON. Cero dependencias: solo `node:*` y `fetch`, TypeScript con type stripping nativo de Node 24. Los adapters de control, ejecución, transporte y escritura se inyectan; los tests los ejercitan contra servidores `node:http` falsos y dobles en memoria que registran sus efectos.

Documentación oficial consultada:

- https://docs.fly.io/sprites/quickstart.md
- https://docs.fly.io/sprites/cli/commands.md
- https://docs.fly.io/sprites/concepts/services.md
- https://docs.fly.io/sprites/concepts/connectors.md
- https://docs.fly.io/sprites/api/sprites/create-a-sprite.md
- https://docs.fly.io/sprites/api/services/create-service.md

## Reconstrucción

`rebuildSprite(plan, deps)` ejecuta, en orden: crear Sprite, aplicar etiquetas, `git clone`, descargar archivos remotos (Box), hidratar el índice (Pinecone), registrar el service y esperar a health. Devuelve el Sprite, la bitácora de pasos y el resultado del health check.

```ts
import { rebuildSprite, createApiSpriteControl, createNodeCommandExecutor, createFsFileWriter, fetchTransport } from '@chicken-dinner/sprite-rebuild';

const transport = fetchTransport();
const result = await rebuildSprite(plan, {
  control: createApiSpriteControl({ token: process.env.SPRITES_TOKEN!, transport }),
  executor: createNodeCommandExecutor(),
  transport,
  files: createFsFileWriter(process.cwd()),
});
```

Los archivos remotos y el índice se piden por `RemoteAuth`:

- `{ kind: 'gateway', provider, connectionId }`: el gateway añade la credencial guardada en la organización; el Sprite **no envía** `Authorization`.
- `{ kind: 'token', baseUrl, token }`: modo directo solo para desarrollo local; la cabecera viaja en la petición, nunca en mensajes ni bitácoras.

Las rutas de escritura son relativas y se validan (sin `..`, sin absolutas, sin caracteres de control). `cloneGit` usa argv sin shell y con `--` antes de la URL.

## Prueba de vida de conectores

`discoverConnectors` lee `/v1/gateway/list` (acepta `connections`, `providers`, `available_providers` y `connectors`; ignora proveedores con solo `setup_url`). `probeConnectors` lanza dos peticiones por conector: una ruta inocua que debe responder 2xx y una ruta prohibida que debe responder 403. Un 403 en la ruta prohibida es éxito de política; un 200 allí es una desviación. El reporte se escribe con `ReportSink` y lleva resumen, estado por check y código de error cuando falla el transporte.

```ts
import { discoverConnectors, probeConnectors, fetchTransport } from '@chicken-dinner/sprite-rebuild';
import { writeFile } from 'node:fs/promises';

const transport = fetchTransport();
const refs = await discoverConnectors(transport);
const report = await probeConnectors(
  { targets: refs.map((ref) => ({ ...ref, innocuousPath: '/files', forbiddenPath: '/admin' })) },
  { transport, sink: { write: (name, content) => writeFile(name, content, 'utf8') } },
);
```

## Errores

`SpriteRebuildError` lleva `code` estable: `invalid_input`, `executor_failed`, `transport_failed`, `api_error`, `health_check_failed`, `policy_violation`, `report_failed` y `timeout`. `policy_violation` está reservado: las desviaciones de la política del connector se reflejan hoy en `ok: false` del check y en el reporte, no como excepción. Este módulo no escribe credenciales en mensajes ni bitácoras: los errores de red solo informan del host y del tamaño de la respuesta. La `stderr` cruda de un comando externo puede contener datos del proceso; `details.stderr` debe tratarse como información sensible y no imprimirse en logs.

## Verificación

```sh
node C:/Users/solan/Documents/Personal/Startup/agente-accion-de-gracias/toolchain/node_modules/typescript/bin/tsc -p packages/sprite-rebuild/tsconfig.json
node --test packages/sprite-rebuild/test/
```

## Trabajo pendiente para el bulk

- La creación del Sprite no es idempotente: cada plan pide un nombre nuevo; reutilizar un Sprite existente requeriría una política explícita de reemplazo (no implementada para no borrar trabajo ajeno).
- Los labels del plan se aplican por CLI (`sprite config update`); no existe adapter REST para esa operación en este paquete.
- No se crean credenciales de connectors: eso sigue siendo una acción humana en el dashboard de Sprites. La comprobación de los conectores ya existentes sí está implementada en `probe.ts`.
- La política de endpoints permitidos/prohibidos del connector no se consulta; la prueba de vida asume que la ruta `forbiddenPath` debe dar 403.
