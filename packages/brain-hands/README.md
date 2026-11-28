# @chicken-dinner/brain-hands

**Sprite casa durable + Sprite desechable que ejecuta lo que escribe el modelo y se tira.** La casa conserva el estado; las manos son workers con TTL que se destruyen al terminar, incluso si el código falla, si vence el TTL o si la destrucción misma falla (en ese caso se informa del error de teardown junto con el original). Es el patrón «happy to set on fire» de Fly: no hay que limpiar a mano lo que el modelo ensució.

Sin dependencias: solo Node ≥ 24 y módulos `node:*`. TypeScript con type stripping nativo (imports `.ts`, `import type` para tipos, sin `enum`, `namespace` ni parameter properties).

## Documentación oficial consultada

- [Sprites Overview](https://docs.fly.io/sprites/) — VM Linux aislada por hardware, útil para ejecutar código generado por modelos y código no confiable; el filesystem persiste y el compute se factura por segundo.
- [Lifecycle and Persistence](https://docs.fly.io/sprites/concepts/lifecycle.md) — el disco ext4 persiste entre pausas; la memoria, los procesos y las conexiones no. De aquí sale la división casa (disco) / manos (desechables).
- [CLI Commands Reference](https://docs.fly.io/sprites/cli/commands.md) — `sprite create --skip-console`, `sprite destroy --force`, `sprite exec -- ...`, `sprite file push/pull`, checkpoints. Es la referencia para el adapter real pendiente.
- [Connectors](https://docs.fly.io/sprites/concepts/connectors.md) — las credenciales viven en el connector; este paquete no maneja tokens ni los escribe en logs.

## Uso rápido

```ts
import { HomeSprite, HandsRunner, MemoryMachineProvider, systemClock } from '@chicken-dinner/brain-hands';
import { createMemoryAuditSink } from '@chicken-dinner/brain-hands';

const provider = new MemoryMachineProvider({ clock: systemClock });

// Casa: estado persistente. Nunca se destruye.
const home = new HomeSprite({ provider, clock: systemClock });
await home.set('modelo', 'claude');

// Manos: el código que escribió el modelo se ejecuta y se tira.
const audit = createMemoryAuditSink();
const hands = new HandsRunner({ provider, clock: systemClock, audit: audit.sink });
try {
  const result = await hands.run({
    code: { source: 'console.log("hola")', language: 'javascript' },
    ttlMs: 300_000,
    timeoutMs: 120_000,
    env: { OUTPUT_FORMAT: 'json' },
  });
  console.log(result.exitCode, result.stdout, result.sourceSha256);
} catch (error) {
  // err.code: 'exec_failed' | 'expired' | 'teardown_failed' | ...
  throw error;
}
```

Para usar el control plane HTTP (cliente real por `fetch`):

```ts
import { HttpMachineProvider, fetchRequester } from '@chicken-dinner/brain-hands';

const provider = new HttpMachineProvider(fetchRequester('http://127.0.0.1:8080'));
```

En tests, `createFakeControlPlaneServer()` de `@chicken-dinner/brain-hands/testing` levanta un servidor `node:http` real con el mismo adapter en memoria, `ManualClock` avanza el tiempo sin dormir y `RecordingMachineProvider` inyecta fallos de destrucción.

## Arquitectura

```
src/
  errors.ts     BrainHandsError con code estable; un fallo nunca es false/null/lista vacía
  clock.ts      puerto Clock inyectable (TTL y marcas de tiempo)
  paths.ts      validación de rutas: sin '..', sin barras inversas, sin NUL
  code.ts       código del modelo -> artefacto (hash sha256, argv, ruta, tamaño)
  audit.ts      eventos seguros: hashes y longitudes, nunca código ni secretos
  port.ts       MachineProvider propio: create/get/list/exec/files/destroy/reapExpired
  memory.ts     adapter en memoria determinista con reaper y handler de exec inyectable
  home.ts       HomeSprite: ensure + estado versionado en el disco durable; no se quema
  hands.ts      withHands (teardown garantizado) + HandsRunner (TTL, exec, auditoría)
  http.ts       protocolo HTTP del control plane + HttpMachineProvider con fetch
  testing.ts    reloj manual, proveedor de registro, servidor HTTP falso
  index.ts      API pública
test/
  contract.ts   suite de contrato del puerto, ejecutada contra memoria y HTTP
  *.test.ts     node:test; 60 pruebas, 0 fallos, 0 skips
  index.ts      barril para `node --test packages/brain-hands/test/` (Node 24)
```

### Garantías

- **Casa durable:** `HomeSprite.ensure()` reutiliza la máquina `role: 'home'` por nombre; su estado es JSON versionado en `/.sprite/brain-hands/state.json`. Un JSON corrupto lanza `state_corrupt`, nunca se finge estado vacío. `MachineProvider.destroy()` rechaza explícitamente las casas con `conflict`.
- **Manos efímeras:** `withHands` crea la máquina, ejecuta el trabajo y **siempre** intenta `destroy`. Si el trabajo falla, se re-lanza su error original después de destruir. Si falla la destrucción, se lanza `teardown_failed` con un `AggregateError` que contiene ambos errores. `HandsRunner` comprueba el TTL antes de escribir/ejecutar; el adapter también barre manos vencidas antes de cada operación.
- **Errores de API:** `get()` lanza `not_found` en vez de devolver `null`; `list()` devuelve `[]` solo si el servidor respondió explícitamente una lista vacía; un cuerpo no JSON o un sobre desconocido lanzan `protocol`. Un error remoto nunca se traduce en éxito ni en ausencia.
- **Sin secretos en logs:** la bitácora registra hash del código, número de bytes, `exitCode`, longitudes de stdout/stderr y cuántas variables de entorno se pasaron (ni nombres ni valores). Los mensajes de error son estáticos y no reproducen mensajes del servidor remoto ni salida del proceso. La salida se devuelve al llamador en `HandsResult`, no se registra.
- **Reloj inyectable:** ninguna decisión de TTL usa `Date.now()` directo; en tests un `ManualClock` avanza el tiempo y dispara vencimientos sin esperas reales.

## Pruebas

```
node C:/Users/solan/Documents/Personal/Startup/agente-accion-de-gracias/toolchain/node_modules/typescript/bin/tsc -p packages/brain-hands/tsconfig.json
node --test packages/brain-hands/test/
```

La forma canónica del paquete es `node --test "packages/brain-hands/test/**/*.test.ts"`. Node 24 no acepta un directorio como argumento de `node --test`; `test/package.json` apunta a `test/index.ts`, que importa las suites reales sin duplicarlas, así que la forma con directorio también funciona.

## Trabajo pendiente para el bulk

Esta entrega cubre el puerto completo, errores tipados, adapters en memoria y HTTP (con servidor falso), casa durable, manos con TTL y teardown garantizado, auditoría sin secretos y la suite de contrato. Queda fuera:

1. **Adapter real de Fly.** `http.ts` habla un control plane local propio, **no** la API de Sprites. El adapter de producción debe envolver `sprite create --skip-console`, `sprite destroy --force`, `sprite exec -- ...` y `sprite file push` (o `api.sprites.dev`) con `node:child_process`/`fetch`, sin tokens en el código, y pasar la misma suite de contrato. No hay credenciales ni llaves en este paquete.
2. **Cancelación real de exec.** El adapter en memoria mide el timeout con el reloj inyectado; el adapter HTTP solo valida el parámetro. Falta abortar el proceso con `AbortSignal` y `sprite sessions kill` cuando se exceda el tiempo.
3. **Reaper de fondo.** Hoy el barrido de manos vencidas es bajo demanda (`reapExpired` / antes de cada operación). Falta un bucle con límite de concurrencia y `TaskHold`-like para que no se acumulen manos huérfanas tras un cold wake.
4. **Escritura concurrente de la casa.** `HomeSprite.set` hace read-modify-write sin CAS. Para varias sesiones simultáneas conviene un `node:sqlite` sobre el disco persistente con revisión y escritura atómica, pasando las mismas pruebas.
5. **Reintento de teardown.** Si `destroy` falla por una desconexión transitoria, se informa pero no se reintenta. Falta backoff acotado y una lista de cuarentena para reclamar manos huérfanas en el próximo arranque.
6. **Política de recursos por mano.** Límites de CPU/memoria/red y una política de salida (qué se puede devolver al modelo) son competencia de `policy`; este módulo solo garantiza aislamiento estructural y TTL.
7. **Checkpoint antes de escribir la casa.** Integrar `checkpoints` sin importarlo: el llamador debería poder pedir un snapshot antes de `HomeSprite.set` y comparar el diff sin restaurar.
8. **Fijar versión de Node para TypeScript.** El lenguaje `typescript` se ejecuta con `node <archivo>.ts` apoyándose en el type stripping nativo de Node 24; en un Sprite con otra versión haría falta un pipeline explícito de transpilación (sin dependencias).
9. **Costo y telemetría.** Sprites se factura por segundo de cómputo; falta registrar duración real, vencimientos y costo estimado por corrida en el estado durable de la casa.
