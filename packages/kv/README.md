# @chicken-dinner/kv

Almacén clave-valor tipado para el monolito hexagonal. Sin dependencias: solo Node 24 y módulos `node:*` (incluido `node:sqlite`). Se ejecuta con type stripping nativo.

Inspirado en Deno KV (claves tupla, versionstamps, `atomic().check().set()`, `watch`, colas) y en la tuple layer de FoundationDB (orden binario de las claves).

## Uso rápido

```ts
import { openSqliteKv } from '@chicken-dinner/kv';

const kv = await openSqliteKv({ path: './data/kv.sqlite' });

// Claves tupla: string, number, bigint, boolean y Uint8Array.
await kv.set(['users', 42, 'profile'], { name: 'Ana', tags: new Set(['admin']) });
const user = await kv.get<{ name: string }>(['users', 42, 'profile']);
console.log(user?.value.name, user?.versionstamp);

// Sesión que expira en una hora.
await kv.set(['sessions', 'abc'], { userId: 42 }, { expireIn: 3_600_000 });

// Listas con async iterator y cursores opacos.
const listing = kv.list<{ name: string }>({ prefix: ['users'] }, { limit: 50, batchSize: 10 });
for await (const entry of listing) console.log(entry.key, entry.value);
const nextPage = kv.list({ prefix: ['users'] }, { limit: 50, cursor: listing.cursor ?? undefined });

// Atómicas con control optimista: el check falla si la clave cambió.
const current = await kv.get<number>(['stock', 'sku-1']);
const result = await kv
  .atomic()
  .check({ key: ['stock', 'sku-1'], versionstamp: current?.versionstamp ?? null })
  .set(['stock', 'sku-1'], (current?.value ?? 0) - 1)
  .commit();
if (!result.ok) console.log('conflicto, reintentar');

// Contadores u64 sin lectura previa: sum, min y max se aplican dentro de la transacción.
await kv.atomic().sum(['metrics', 'requests'], 1).max(['metrics', 'peak'], 17).commit();

// Watch: emite cuando cambian las claves observadas.
const controller = new AbortController();
for await (const event of kv.watch([['stock', 'sku-1']], { signal: controller.signal, initial: true })) {
  console.log(event.entry?.value ?? 'borrado');
}

// Colas con reintentos y backoff.
await kv.enqueue({ type: 'email', to: 'ana@example.com' }, { delay: 5_000 });
const listener = kv.listenQueue(
  async (message, { attempt }) => {
    if (attempt > 0) console.log('reintento', attempt);
    await sendEmail(message);
  },
  { maxAttempts: 5 },
);
await listener.stop();

await kv.close();
```

Los tests usan el reloj manual y la memoria desde `@chicken-dinner/kv/testing`:

```ts
import { createMemoryKv } from '@chicken-dinner/kv/testing';

const { store, clock } = createMemoryKv();
await store.set(['s'], 1, { expireIn: 1000 });
clock.advance(1000);
```

## Arquitectura

```
src/
  types.ts      contrato público: KvStore, Entry, Key, AtomicBuilder, watch, colas, LIMITS
  errors.ts     KvError con código estable (invalid_key, invalid_value, invalid_option,
                invalid_cursor, corrupt, unsupported, closed, remote, transport, migration)
  keys.ts       codificador binario ordenable de tuplas
  value.ts      codec versionado de valores
  bytes.ts      escritor/lector binario, comparación, hex, base64url
  engine.ts     lógica pura de transacciones: evaluateAtomic y runAtomic (común a todos los adapters)
  driver.ts     puerto de bajo nivel (KvDriver) que implementa cada adapter
  store.ts      fachada tipada: validación, decodificación, listas con cursores, atómicas, watch
  queue.ts      colas sobre el propio KV con leases, reintentos y cola de muertos
  transport.ts  transporte HTTP inyectable y resolución de endpoints (token o gateway de Sprites)
  async.ts      espera cancelable
  testing.ts    adapter de memoria, reloj manual (solo para tests)
  adapters/
    sqlite.ts   adapter node:sqlite: WAL, transacciones, migraciones versionadas, barrido de expirados
test/
  contract.ts   suite de contrato: todo adapter debe pasarla
  *.test.ts     pruebas unitarias del codificador, codec, transporte y adapters
```

Los adapters solo implementan `KvDriver`: lectura de claves, escaneo por rango, escritura simple, `remove` y `atomic(plan, now)`. La semántica (checks, `sum`/`min`/`max` en u64, expiración, versionstamps) vive en `engine.ts` y es idéntica en todos. `runAtomic` pide al adapter una transacción con tres operaciones: leer las claves del plan, obtener el siguiente versionstamp y escribir el resultado.

### Claves

- Partes: `string`, `number`, `bigint`, `boolean`, `Uint8Array`.
- Codificación: un byte de tipo por parte, con el orden `bytes < string < enteros (bigint) < dobles < false < true`. Strings y bytes terminan en `0x00` y escapan `0x00` como `0x00 0xff`. Los enteros usan longitud variable con orden preservado; los dobles usan IEEE-754 con el bit de signo invertido para que el orden de bytes sea numérico.
- Todo `number` se codifica como double, así que `-1`, `0`, `0.5` y `2^60` se ordenan numéricamente aunque estén mezclados. Un `bigint` tiene su propia codificación entera y ordena con otros `bigint`; no es igual a su `number` equivalente dentro de una clave.
- Un prefijo de tupla es un prefijo de bytes: el rango de `{ prefix }` es `[prefijo, prefijo + 0xff)`.
- Al decodificar, un entero seguro vuelve como `number` y uno no seguro como `bigint`.
- Límite: 2048 bytes por clave. Los surrogates sueltos se rechazan.

### Valores

Codec versionado (`CODEC_VERSION = 1`). Soporta `undefined`, `null`, booleanos, `number` (float64, incluidos `NaN`, `±Infinity`, `-0`), `bigint`, strings UTF-8 estrictas, `Uint8Array`, `Date`, arrays, `Map`, `Set` y objetos planos. Los objetos planos se reconstruyen con `Object.fromEntries`, así que `__proto__` no contamina el prototipo. Las funciones, símbolos, instancias de clase y ciclos lanzan `invalid_value`. Límite: 1 MiB por valor.

### Versionstamps

Cadena de 20 hexadecimales en minúscula, de ancho fijo: el orden lexicográfico coincide con el orden numérico. Cada escritura lleva el versionstamp de su transacción. En `sqlite`, un contador en `kv_meta` se incrementa dentro de la transacción. Una atómica fallida también consume un valor del contador: los huecos son esperables y no afectan al orden.

### Atómicas

```ts
kv.atomic()
  .check({ key, versionstamp })   // null: la clave no debe existir (o estar expirada)
  .set(key, value, { expireIn })
  .delete(key)
  .sum(key, n)                    // módulo 2^64; n puede ser negativo
  .min(key, n) / .max(key, n)     // n en [0, 2^64)
  .commit()                       // -> { ok: true, versionstamp } | { ok: false, versionstamp: null, failedCheck }
```

Todo o nada: si un check falla o una mutación lanza, no se escribe nada. Sumar sobre un valor que no es u64 lanza `invalid_value`.

### Listas y cursores

`list` devuelve un `KvListing` que es un `AsyncIterable` con la propiedad `cursor`. El cursor es opaco (base64url de JSON con versión, sentido y última clave). Reanudar exige el mismo sentido y un cursor dentro del selector; si no, `invalid_cursor`. `batchSize` solo afecta al número de filas por consulta al adapter.

### Watch

Sondeo por intervalo (`pollIntervalMs`, 100 ms por omisión) que compara versionstamps. Emite `{ key, entry }` con `entry: null` cuando la clave se borra o expira. Termina con la señal, con el `break` del consumidor o al cerrar el almacén.

### Colas

Tres espacios de claves bajo el prefijo reservado `__kvq`: `ready`, `inflight` y `dead`. Reclamar un mensaje es una atómica que verifica el versionstamp: dos workers nunca reciben el mismo mensaje a la vez. Un fallo lo devuelve a `ready` con backoff (`250 ms * 2^(n-1)`, máximo 60 s, sobrescribible). Tras `maxAttempts` pasa a `dead`. Si un worker muere, su lease (`leaseMs`, 30 s por omisión) vence y el mensaje se reentrega con un intento más.

Garantía: al menos una vez, siempre que el handler termine dentro del lease. Un handler más lento que el lease puede causar una segunda entrega. `enqueue` devuelve el id del mensaje.

### Adapter node:sqlite

- Tabla `kv_entries` `WITHOUT ROWID` con clave `BLOB`. SQLite compara BLOBs con `memcmp`, así que el índice primario ya tiene el orden de bytes de las tuplas.
- Modo WAL, `busy_timeout` de 5 s y `synchronous = NORMAL`.
- Una sola transacción abierta por conexión: las operaciones pasan por una cola interna.
- Migraciones versionadas en `kv_schema` (`SQLITE_MIGRATIONS`). Una base con un esquema más nuevo que el código se rechaza con `migration`. Si la migración falla, la transacción se revierte y la conexión se cierra.
- Expiración perezosa más barrido periódico (`sweepIntervalMs`, 60 s, `0` lo desactiva). `driver.sweep()` devuelve las filas borradas.

## Semántica de concurrencia

- **Memoria y sqlite**: `serializable`. Las atómicas se serializan; la suite de contrato comprueba que 40 `sum` concurrentes suman exactamente 40 y que 20 incrementos con control optimista no pierden ninguno.
- Los adapters remotos de `features.atomic = 'best-effort'` o `'none'` deben declararlo y saltar los tests de concurrencia (la suite de contrato aún no los hace opcionales; ver pendientes).

## Pruebas

```
node --test "packages/kv/test/**/*.test.ts"
```

La suite de contrato (`test/contract.ts`) se instancia para memoria y para `node:sqlite` en memoria y en archivo WAL. Las pruebas específicas cubren el codificador de claves, el codec, el transporte (con un servidor `node:http` real) y el comportamiento propio de sqlite (persistencia, WAL, migraciones, barrido, cierre).

## Trabajo pendiente para el bulk

Este paquete entrega el núcleo, la memoria, `node:sqlite`, la suite de contrato y el transporte. Lo siguiente queda fuera de esta entrega:

### 1. Adapter Turso / libSQL por HTTP (protocolo Hrana)

- Documentación: https://docs.turso.tech/sdk/http/reference (endpoint `POST /v2/pipeline` en `https://<db>-<org>.turso.io`, `Authorization: Bearer`).
- Plan: reutilizar `SQLITE_MIGRATIONS` y las sentencias de `adapters/sqlite.ts` (mismo SQL). Cada `atomic` abre un stream: `BEGIN IMMEDIATE` y las lecturas en el primer request, el contador de versionstamps en el segundo, las escrituras y `COMMIT` en el tercero, y `close` al final. El `baton` mantiene la conexión entre requests. Si `evaluate` falla, el `close` revierte la transacción.
- Codificación de valores: `integer` y `text` van como strings, `blob` con `base64`, `null` como `{ type: 'null' }`.
- Documentación no cubierta por la página de referencia: `want_rows`, `step_results`, la forma exacta de los errores por sentencia y el código `SQLITE_BUSY`. Hay que verificarlos contra la implementación antes de depender de ellos; el reintento por `SQLITE_BUSY` (3–5 intentos) queda por definir.
- Tests: servidor falso con `node:http` que ejecute el SQL sobre `node:sqlite` en un archivo temporal, con streams como conexiones separadas.
- Transporte: `resolveEndpoint('turso', auth)` ya existe; con el modo gateway la ruta queda `https://api.sprites.dev/v1/gateway/turso/<connection_id>/v2/pipeline`, sin cabecera `Authorization`.

### 2. Adapter Upstash Redis REST

- Documentación: https://upstash.com/docs/redis/features/restapi (formato `REST_URL/COMANDO/args`, cuerpo JSON con el comando como array, `POST /multi-exec` con array bidimensional, respuestas `{ result }` o `{ error }`).
- Limitación: WATCH, UNWATCH y DISCARD no existen por REST. Un atómico no puede validar checks y escribir de forma aislada: el adapter declarará `features.atomic = 'best-effort'`. Las lecturas (`MGET`), las comprobaciones y los `sum`, `min` y `max` se calculan en el cliente, así que dos escritores concurrentes pueden perder un incremento. Las escrituras van en `MULTI/EXEC`. Documentarlo como limitación conocida. Si se necesita aislamiento real, evaluar `EVAL` con un script Lua (que sí es un comando Redis estándar), pero no está verificado contra la documentación REST de Upstash.
- Diseño: valor en `kv:e:<hex>` como envelope JSON con `value` en base64, `versionstamp` y `expiresAt`. Índice ordenado `kv:idx` con `ZADD` y score 0 sobre la clave en hexadecimal: el orden lexicográfico del hex coincide con el de bytes, así que `ZRANGEBYLEX` y `ZREVRANGEBYLEX` sirven para los rangos. El versionstamp sale de `INCR kv:vs`.
- Expiración: perezosa (el envelope guarda `expiresAt`). Las filas expiradas no se barren; quedan hasta sobrescribirse o borrarse.
- Tests: servidor falso con `node:http` que implemente GET, MGET, SET, DEL, INCR, ZADD, ZREM, ZRANGEBYLEX, ZREVRANGEBYLEX y `multi-exec`.
- Transporte: `resolveEndpoint('upstash', auth)`.

### 3. Adapter Cloudflare Workers KV

- Documentación: https://developers.cloudflare.com/api/resources/kv/ (base `/accounts/{account_id}/storage/kv/namespaces/{namespace_id}`, `GET/PUT/DELETE /values/{key_name}`, `GET /keys` con `prefix`, `limit` y `cursor`, envelope `{ success, errors, messages, result }`).
- Consistencia eventual. Las operaciones no soportadas lanzan `KvError('unsupported')`: `atomic` (con checks, `sum`, `min` o `max`), `listenQueue` (requiere atómicas), y `reverse` en `list`. `features.atomic = 'none'`, `reverse = false`.
- Soportado: `get`, `getMany` (una petición por clave), `set`, `delete`, `list` con prefijo (el prefijo común de `start` y `end` como filtro en el servidor, el resto en cliente), y `watch` por sondeo.
- Expiración: `expiration_ttl` tiene un mínimo de 60 s (verificar en la referencia por método). El envelope guarda `expiresAt` exacto para expirar de forma perezosa.
- Claves: hexadecimal de los bytes de la clave, porque el nombre de clave en la URL debe ser texto seguro. Hay que confirmar en la referencia el límite de longitud del nombre; si es de 512 caracteres, equivale a 256 bytes binarios por clave.
- Versionstamp: generado en cliente (`ms` en 12 hex + secuencia en 8 hex), monotónico dentro del proceso.
- Tests: servidor falso con `node:http` que imite el envelope y las rutas documentadas.

### 4. CounterStore para @chicken-dinner/policy

- La interfaz `CounterStore` de `packages/policy/src/budget.ts` se define localmente (estructural, sin importar policy).
- Plan: cada campo de cada contador es una clave tupla (`[ns, counterKey, 'committed' | 'held', 'calls' | 'tokens' | 'usd']`). `usd` se guarda en nano-unidades enteras (policy redondea a 9 decimales). Un `transact` lee los campos con `getMany`, llama a `fn(current)`, calcula los deltas y emite una atómica con `check` de cada versionstamp leído y `sum` por cada delta distinto de cero. Los deltas negativos funcionan gracias al envolvimiento módulo 2^64, siempre que los valores no sean negativos. Si el check falla, se reintenta hasta un máximo (50); después, `KvError('conflict')`.
- Requiere `features.atomic === 'serializable'` para ser exacto. Con `best-effort` (Upstash) el contador puede desviarse bajo concurrencia.

### 5. Otras ampliaciones y decisiones abiertas

- Watch por notificación (push) en lugar de sondeo, para sqlite y memoria. Hoy el sondeo es común a todos los adapters.
- Un barrido de expirados para los adapters remotos que no lo tienen de forma nativa.
- Namespaces o prefijos de tenant en el facade, si el monolito los necesita.
- Lease renovable para tareas largas de cola (hoy el lease es fijo y un handler lento puede duplicar la entrega).
- Tests de concurrencia opcionales por capacidad en la suite de contrato: hoy asumen `serializable`.
- Cierre de conexiones pendientes en `close()` del adapter sqlite con transacciones en vuelo (hoy espera a la cola interna).
- Exportar `SqliteDriver.sweep` y el intervalo como parte del facade público si los consumidores lo necesitan.
