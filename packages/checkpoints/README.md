# @chicken-dinner/checkpoints

Checkpoints de Sprites con comentario antes de lo riesgoso, inspección del estado anterior **sin restaurar**, restore confirmado y bitácora de razones. Sin dependencias: solo Node ≥ 24 y módulos `node:*`, ejecutado con type stripping nativo.

Documentación oficial: https://docs.fly.io/sprites/concepts/checkpoints
Referencia de comandos: https://docs.fly.io/sprites/cli/commands.md#checkpoints
Test runner (argumentos/globs): https://nodejs.org/api/test.html#running-tests-from-the-command-line

## Qué hace

- **create**: exige comentario no vacío y registra `reason` y `actor` en la bitácora.
- **list**: pasa por el puerto `CheckpointControl` (CLI o gateway); respeta `includeAuto`.
- **diff**: compara `/.sprite/checkpoints/vN/<ruta>` contra la ruta actual. Solo lee; nunca restaura ni escribe. Diff unificado propio (LCS), sin depender del binario `diff`.
- **restore**: exige frase exacta `restore <id>` y `confirmation.by`; opcionalmente crea un checkpoint de seguridad antes. Registra razón, actor y confirmante.
- **ledger**: JSONL con `at`, `action`, `id`, `reason`, `comment`, `actor`, `confirmation`. Una entrada corrupta lanza `CheckpointError('corrupt')`, no se salta.

La bitácora es del agente, no del Sprite: guarda **por qué** se tomó cada decisión, algo que el checkpoint no registra.

## Uso rápido

```ts
import {
  CheckpointError,
  checkpointPath,
  createCheckpointManager,
  createCliControl,
  createLocalFileStore,
  createProcessCommandExecutor,
} from '@chicken-dinner/checkpoints';

const manager = createCheckpointManager({
  control: createCliControl({ executor: createProcessCommandExecutor(), mode: 'sprite-env' }),
  files: createLocalFileStore(),
  ledgerPath: './bitacora.jsonl',
});

const base = await manager.create({
  comment: 'estado limpio antes de migrar',
  reason: 'migración de esquema sin rollback automático',
  actor: 'agente-1',
});

// Leer el archivo del checkpoint sin tocar el filesystem actual.
const rutaAnterior = checkpointPath(base.id, '/etc/hosts');
const diff = await manager.diff({ id: base.id, path: '/etc/hosts', context: 3 });
console.log(diff.text);

// Restore con aprobación humana explícita.
try {
  await manager.restore({
    id: base.id,
    reason: 'la migración rompió el arranque',
    actor: 'agente-1',
    confirmation: { phrase: `restore ${base.id}`, by: 'humano' },
    checkpointBefore: { comment: 'estado justo antes del rollback' },
  });
} catch (error) {
  if (!(error instanceof CheckpointError)) throw error;
  // code: confirmation_required | not_found | invalid | transport | ...
}
```

Desde fuera del Sprite se usa `mode: 'sprite'` con `sprite` y `org` opcionales; el ejecutor recibe `argv` sin shell, así que un comentario con comillas no se interpreta como comando. También existe `createGatewayControl({ provider, connectionId, transport })` sobre `https://api.sprites.dev/v1/gateway/...`: nunca envía `Authorization`.

Para tests:

```ts
import { createFakeRuntime } from '@chicken-dinner/checkpoints/testing';

const runtime = createFakeRuntime();
await runtime.manager.create({ comment: 'base' });
assert.deepEqual(runtime.control.restored, []);
```

## Arquitectura

```
src/
  port.ts        puerto CheckpointControl/CheckpointManager, FileStore, errores tipados, validación de ids y rutas
  core.ts        orquestación: comentario obligatorio, diff sin restaurar, confirmación de restore, bitácora JSONL
  diff.ts        LCS y formato unificado de hunks, con límites y marca de fin de archivo
  cli.ts         control por `sprite checkpoint ...` / `sprite-env checkpoints ...`; ejecutor inyectable
  gateway.ts     control HTTP inyectable; parseo JSON/NDJSON y clasificación de errores
  file-store.ts  filesystem local; ENOENT -> not_found, resto -> io
  testing.ts     runtime falso en memoria, control falso, filesystem falso y ejecutor falso
  index.ts       API pública
test/
  contract.ts    suite reutilizable del puerto
  *.test.ts      contrato, diff, CLI, gateway y filesystem local
  index.ts       entrada para `node --test packages/checkpoints/test/` (ver abajo)
```

`CheckpointError` tiene `code` estable (`invalid`, `not_found`, `confirmation_required`, `io`, `transport`, `auth`, `parse`, `unexpected_output`, `binary`, `too_large`, `corrupt`) y `status` opcional. Ninguna operación devuelve "no" ni una lista vacía para disfrazar un fallo: la lista vacía de `parseCheckpointList` solo aparece cuando la CLI dice explícitamente que no hay checkpoints.

Node 24 interpreta un argumento de directorio de `node --test` como la ruta de un módulo, no como un glob. Por eso `test/package.json#main` apunta a `test/index.ts`, que importa las suites solo cuando se invoca el directorio; con globs, cada `*.test.ts` se descubre directamente.

## Pruebas

```
node C:/Users/solan/Documents/Personal/Startup/agente-accion-de-gracias/toolchain/node_modules/typescript/bin/tsc -p packages/checkpoints/tsconfig.json
node --test packages/checkpoints/test/
node --test "packages/checkpoints/test/**/*.test.ts"
```

## Trabajo pendiente para el bulk

1. **Adapter del socket de gestión dentro del Sprite.** La documentación describe `GET /v1/checkpoints` y `POST /v1/checkpoint` (NDJSON) sobre `/.sprite/api.sock` usando `curl --unix-socket`. Falta un `HttpTransport` sobre `node:net` hablando HTTP/1.1 por Unix socket, con la misma suite de contrato. No se implementó aquí para no inventar el formato de progreso ni los errores del socket.
2. **Rutas REST de restore y listado por gateway.** `POST /v1/checkpoint` y `GET /v1/checkpoints` están documentadas como socket; `POST /v1/checkpoint/<id>/restore` y el prefijo `/v1/gateway/...` para checkpoints son **supuestos no verificados** en `gateway.ts`. Confirmarlos contra un Sprite real antes de depender de ellos; el código ya tipa cualquier respuesta inesperada como error.
3. **Parseo estricto de `list`.** El formato tabular de `sprite checkpoint list` no está fijado en la documentación. Hoy se aceptan IDs `vN`/`auto-*` en cualquier-columna; conviene fijar un parser por columnas y añadir tests de regresión con salida real.
4. **Restores concurrentes y bloqueo de bitácora.** `appendText` es atómico por proceso, pero dos managers sobre la misma bitácora pueden intercalar entradas. Falta un lock (o un apéndice por archivo por operación) y una prueba de concurrencia.
5. **Retención y poda.** La documentación indica que los checkpoints automáticos se podan y que no se puede borrar el checkpoint actual. Falta un puerto `prune` con política configurable y tests con el control falso.
6. **Diff de binarios y de árboles completos.** Hoy un byte NUL lanza `binary`; no hay extracción de texto desde un snapshot usando `similar` u otro formato. Tampoco hay diff recursivo de directorios contra `/.sprite/checkpoints/vN/`.
