# @chicken-dinner/core

Kernel sin I/O del monorepo. Lo usan todos los paquetes; no depende de nada más. Solo Node 24 y módulos `node:*` (`node:crypto` para ULID). Se ejecuta con type stripping nativo.

Estado: **fase base**. Implementado y probado: errores, Result, reloj, duraciones, logger, event bus, retry, cancelación, ULID, semáforo y mutex. Los contratos de config, plugins, scheduler y rate limit son solo interfaces (ver "Trabajo pendiente para el bulk").

## Arquitectura

```
src/
  errors.ts       CdError, códigos estables, toCdError
  redact.ts       serialización segura y detección de claves sensibles (única fuente de redacción)
  clock.ts        Clock inyectable (systemClock)
  result.ts       Result<T, E> y combinadores
  duration.ts     "5m", "1h30m" <-> milisegundos
  logger.ts       logger estructurado, sinks (consola, JSON lines, memoria)
  events.ts       EventBus tipado por mapa de eventos
  retry.ts        retry con backoff exponencial y jitter
  cancel.ts       sleep, abortable, withTimeout, createDeadline
  ulid.ts         ULID monotónico propio
  concurrency.ts  Semaphore y Mutex
  contracts.ts    interfaces: ConfigLoader, PluginRegistry, Scheduler, RateLimiter (solo tipos)
  testing.ts      reloj manual, sleep falso, random determinista (subpath ./testing)
  index.ts        API pública
```

Principios:

- **Sin I/O en el kernel.** Lo que mira el tiempo recibe un `Clock`; lo que espera recibe un `AbortSignal`; lo que aleatoriza recibe un `random` inyectable. Así todo es determinista en tests.
- **Fallos esperados como valor, bugs como excepción.** Las funciones de aplicación devuelven `Result<T, CdError>`. Las precondiciones inválidas de programador lanzan `CdError` con `invalid_argument`.
- **Un único punto de redacción.** `redact()` lo usan el logger (antes de cualquier sink) y `CdError.toJSON()`. Nunca se serializa un secreto por otra vía.
- **Errores con código estable.** El código es parte del contrato y no se renombra una vez publicado.

## Convenciones de códigos de error

- Minúsculas, segmentos separados por punto, guion bajo dentro de un segmento: `config.invalid`, `plugin.missing_dependency`.
- Los códigos del kernel están en `CORE_ERROR_CODES`: `internal`, `invalid_argument`, `invalid_duration`, `invalid_cron`, `cancelled`, `timeout`, `id.overflow`, `plugin.duplicate`, `plugin.cycle`, `plugin.missing_dependency`, `config.invalid`.
- Cada paquete usa su espacio de nombres: `kv.conflict`, `blob.not_found`.
- `CdError` valida el formato en construcción y lanza `TypeError` si es inválido.
- `retryable` es explícito y por defecto `false`. `retry()` no reintenta un `CdError` no reintentable.

## Uso

### Errores y Result

```ts
import { CdError, err, ok, andThen, mapErr, unwrapOr, fromPromise, all } from '@chicken-dinner/core';

function parsePort(text: string) {
  const port = Number(text);
  return Number.isInteger(port) && port > 0
    ? ok(port)
    : err(new CdError('config.invalid', 'Puerto no válido', { details: { text } }));
}

const port = unwrapOr(parsePort('x'), 8080);
const pair = all([parsePort('80'), parsePort('443')]); // ok([80, 443]) o el primer error
const body = await fromPromise(fetch('https://example.com'), (cause) => new CdError('internal', 'red', { cause }));
```

`toJSON()` redacta `details` y `cause`, así que es seguro registrar o devolver un error serializado.

### Reloj y duraciones

```ts
import { systemClock, parseDuration, formatDuration } from '@chicken-dinner/core';

const ttl = parseDuration('1h30m'); // ok(5_400_000)
formatDuration(5_400_000); // "1h30m"
```

Las duraciones admiten `ms`, `s`, `m`, `h`, `d`, decimales y combinaciones sin espacios.

### Logger

```ts
import { createLogger, consoleSink, jsonLinesSink } from '@chicken-dinner/core';

const logger = createLogger({
  sinks: [consoleSink({ format: 'pretty' }), jsonLinesSink((line) => process.stdout.write(line))],
  threshold: 'info',
  bindings: { service: 'app' },
});

const request = logger.child({ requestId: 'r-1' });
request.info('ok', { apiKey: 'sk-1', user: 'ana' }); // apiKey -> "[REDACTED]"
```

Sinks disponibles: `consoleSink`, `jsonLinesSink(write)`, `memorySink({ limit })` (para tests). Un sink que lanza no afecta a los demás; el error va a `onSinkError`.

### EventBus

```ts
import { EventBus, type EventMap } from '@chicken-dinner/core';

type Events = {
  'job.done': { id: string };
  'job.failed': { id: string; reason: string };
} & EventMap;

const bus = new EventBus<Events>({ onError: (failure) => logger.error('listener', { type: failure.type }) });
const off = bus.on('job.done', (payload) => console.log(payload.id));
bus.once('job.failed', ({ reason }) => console.log(reason));
bus.on('*', (event) => audit(event.type, event.payload));

const report = bus.emit('job.done', { id: 'a' }); // { delivered, failures }
await bus.emitAsync('job.done', { id: 'b' });    // espera a los handlers asíncronos
off();
```

`emit` es síncrono y aísla cada handler: uno que lanza no impide a los demás. `emitAsync` además espera promesas y reporta rechazos.

### Retry, cancelación y plazos

```ts
import { retry, withTimeout, sleep, createDeadline } from '@chicken-dinner/core';

const data = await retry((attempt) => callApi(attempt), {
  maxAttempts: 5,
  baseDelayMs: 200,
  maxDelayMs: 5_000,
  maxElapsedMs: 20_000,
  signal: controller.signal,
  onRetry: ({ attempt, delayMs }) => logger.warn('reintento', { attempt, delayMs }),
});

const fast = await withTimeout(2_000, (signal) => fetch(url, { signal }));

const deadline = createDeadline(10_000);
deadline.assertActive(); // lanza "timeout" si venció
```

`retry` usa jitter completo por defecto. Recibe `clock`, `sleep` y `random` inyectables para tests (ver `createFakeSleep` y `cyclingRandom` en `./testing`).

### ULID

```ts
import { ulid, ulidTime, isUlid, createUlidFactory } from '@chicken-dinner/core';

const id = ulid();          // 26 caracteres, ordenable por tiempo
ulidTime(id);               // ms de creación
```

Dentro del mismo milisegundo el componente aleatorio se incrementa, así que los ids de un generador siempre ordenan en orden de creación. Si el reloj retrocede, el generador mantiene el último tiempo.

### Concurrencia

```ts
import { Semaphore, Mutex } from '@chicken-dinner/core';

const pool = new Semaphore(4);
const results = await Promise.all(urls.map((url) => pool.run(() => fetch(url), signal)));

const lock = new Mutex();
await lock.runExclusive(() => writeFile());
```

Las esperas son FIFO y cancelables; un waiter cancelado sale de la cola sin consumir permiso.

### Tests

```ts
import { createManualClock, createFakeSleep, cyclingRandom } from '@chicken-dinner/core/testing';

const clock = createManualClock(0);
const fake = createFakeSleep(clock);
await retry(task, { sleep: fake.sleep, clock, random: cyclingRandom([0.5]), jitter: 'full' });
```

## Contratos pendientes de implementación

`ConfigLoader`, `PluginRegistry`, `Scheduler` y `RateLimiter` están definidos en `src/contracts.ts` como interfaces documentadas. No tienen implementación en esta fase: no hay código que finja funcionar.

## Trabajo pendiente para el bulk

Cada ítem indica el contrato que cumplir y los tests esperados.

1. **ConfigLoader** (`contracts.ts`): fuentes `env` (con prefijo y separador de anidado), objeto literal, JSON (texto o archivo, el archivo vía el paquete que aporte I/O), combinación en orden con sobrescritura, mini-esquema de validación propio (tipos string/number/boolean/enum, requeridos, valores por defecto, rangos) que devuelva `config.invalid` con las rutas fallidas, y soporte de **secretos**: campos marcados que nunca aparecen en logs ni en `toJSON` (reutilizar `redact` con `extraKeys`).
2. **PluginRegistry** (`contracts.ts`): registro con `plugin.duplicate`, dependencias declaradas (`dependsOn`), **orden topológico** determinista (Kahn, desempate por nombre) con `plugin.cycle` y `plugin.missing_dependency`, arranque en orden con rollback de los ya arrancados si uno falla, y parada en orden inverso.
3. **Scheduler** (`contracts.ts`): parser de cron de **5 campos** (minuto, hora, día del mes, mes, día de la semana) con listas, rangos, pasos y `*`; cálculo de la **próxima ejecución** estrictamente posterior a un instante, en UTC, con `invalid_cron` para expresiones inválidas y manejo de meses cortos y del día del mes/semana; ejecución de jobs con `AbortSignal` y `stopAll`.
4. **RateLimiter** (`contracts.ts`): **token bucket** por clave con capacidad y tasa de recarga, reloj inyectable, `consume` no bloqueante con `retryAfterMs`, y `take` que espera de forma cancelable.
5. **LRUCache con TTL**: capacidad máxima, expiración por reloj inyectable, `get`/`set`/`delete`/`has`, eviction del menos recientemente usado, y limpieza perezosa más un método `prune()`.
6. **Utilidades de streams**: `lines(readable)` (async iterable de líneas con soporte de `\r\n` y líneas parciales), `tee` (duplicar un stream sin perder backpressure), `collect` (con límite de bytes) y `limit` (cortar tras N elementos o bytes, cancelando la fuente). Solo `node:stream`, sin I/O propio.
7. **Hashing y encoding**: SHA-256 y HMAC-SHA-256 sobre `node:crypto` (con comparación en tiempo constante), y encoding hex, base64 y base64url tanto para bytes como para strings UTF-8, con validación estricta de entrada.
8. **Tests de propiedades** para el kernel: round-trip de `parseDuration`/`formatDuration`, monotonía de ULID con relojes arbitrarios, invariantes del Semaphore (nunca más de `capacity` activos) y del EventBus (`once` se ejecuta exactamente una vez), y que `redact` nunca deja pasar una clave sensible en un objeto anidado generado.

## Limitaciones conocidas de esta fase

- `systemClock` usa `Date.now()`, que puede saltar si cambia la hora del sistema. Para medir intervalos largos en producción convendría un reloj monotónico; hoy no hay uno en el kernel.
- Los timers de `sleep` y `withTimeout` son reales (`setTimeout`), no pasan por el `Clock` inyectado. Para tests de plazos usa `createDeadline` con reloj manual.
- `withTimeout` rechaza en cuanto vence el plazo, pero no puede detener un trabajo que ignore el `signal`.
- Los paquetes ya integrados tienen sus propios errores y helpers locales. Se migrarán a `core` en la integración; el API está pensado para que lo adopten sin cambios de forma.

## Comandos

```
node --test "packages/core/test/**/*.test.ts"
node C:/Users/solan/Documents/Personal/Startup/agente-accion-de-gracias/toolchain/node_modules/typescript/bin/tsc -p packages/core/tsconfig.json
```
