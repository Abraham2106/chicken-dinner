# @chicken-dinner/sprite-runtime

Runtime para correr **dentro de un Sprite de Fly.io**: registra services con `sprite-env`, mantiene tareas vivas con la Tasks API sobre `/.sprite/api.sock`, detecta que el Sprite durmió y despertó («¿qué cambió mientras dormía?») y reanuda trabajos idempotentes sin dejar que el tiempo viaje.

Sin dependencias: solo Node ≥ 24 y módulos `node:*`. TypeScript con type stripping nativo (imports `.ts`, `import type` para tipos, sin `enum`, `namespace` ni parameter properties).

## Documentación oficial consultada

- [Lifecycle and Persistence](https://docs.fly.io/sprites/concepts/lifecycle.md) — activo → warm → cold; el disco persiste, la memoria y las conexiones no; el proxy despierta al Sprite.
- [Services](https://docs.fly.io/sprites/concepts/services.md) — `sprite-env services create ... --cmd ... --args a,b,c --http-port 8080`, NDJSON de arranque, reinicios y dependencias.
- [Keeping a Sprite Running](https://docs.fly.io/sprites/keeping-sprites-running.md) — Tasks API en `/.sprite/api.sock`, host virtual `sprite`, `POST/PUT/DELETE /v1/tasks[/:name]`, heartbeat de 5 min cada 60 s, máximo 1 h por tarea.
- [Connectors](https://docs.fly.io/sprites/concepts/connectors.md) — `https://api.sprites.dev/v1/gateway/<provider>/<connection_id>/<path>`, sin header `Authorization`.
- [Cryo:Freezing running agents on Sprites](https://community.fly.io/t/freezing-running-agents-on-sprites-with-criu-7-things-the-docs-dont-mention/29179) — `boot_id` sobrevive a un restore; hay que emparejarlo con el inicio de PID 1; los timers cuentan tiempo despierto y `CLOCK_MONOTONIC` no viaja entre Sprites. Es la motivación del detector de sueño de este paquete.

## Uso rápido

```ts
import { SpriteServices, systemExecutor, TasksClient, TaskHold, WakeGate, SleepDetector } from '@chicken-dinner/sprite-runtime';

// 1. Un service HTTP que el proxy despierta en el puerto 8080.
const services = new SpriteServices(systemExecutor());
await services.registerHttpService({ name: 'web', cmd: 'node', args: ['server.js'] });

// 2. Una hold que impide que el Sprite se pause mientras trabaja el agente.
const client = new TasksClient();
const hold = new TaskHold({ client, name: 'agent' });
const resultado = await hold.run(async () => {
  // 3. Antes de cada acción, preguntar qué pasó mientras dormía.
  const gate = new WakeGate({ detector: new SleepDetector() });
  gate.requireClear(); // lanza SleepGateError si hubo sueño
  return 'hecho';
});
```

Si hubo despertar, `gate.requireClear()` lanza `SleepGateError` con la pregunta y la evidencia. El trabajo no continúa hasta responder con hallazgos reales:

```ts
const decision = gate.check();
if (!decision.allowed) {
  const respuesta = gate.reconcile(['cambió el checkpoint v3', 'venció el token']);
  console.log(respuesta.question, respuesta.findings);
}
```

Los pasos idempotentes guardan su marca en disco y se retoman tras un cold boot:

```ts
import { FileProgressStore, StepRunner } from '@chicken-dinner/sprite-runtime';

const runner = new StepRunner({
  jobId: 'digest-diario',
  steps: [
    { id: 'leer', label: 'Leer correos', run: () => 'leído' },
    { id: 'resumir', label: 'Resumir', run: () => 'resumen' },
  ],
  store: new FileProgressStore({ baseDir: '/.sprite/progress' }),
  gate,
});
await runner.run(); // en el segundo arranque omite "leer" y "resumir"
```

## Arquitectura

```
src/
  errors.ts      RuntimeError con code estable; nunca false/null por fallo de API
  transport.ts   puerto Executor e implementación con node:child_process
  services.ts    sprite-env services create/get/list/start/stop/restart/signal/delete
  socket.ts      HTTP sobre /.sprite/api.sock, requester inyectable (node:http)
  tasks.ts       TasksClient + Heartbeat + TaskHold
  clock.ts       reloj de pared vs monotónico, boot_id y PID 1; SleepDetector
  wake.ts        WakeGate: bloquea hasta responder "¿qué cambió mientras dormía?"
  steps.ts       pasos idempotentes con marca atómica en disco (StepRunner)
  gateway.ts     constructor de URLs del gateway de connectors (sin credenciales)
  testing.ts     reloj manual, ejecutor falso, servidor Tasks falso, stores en memoria
  index.ts       API pública
test/
  contract.ts    suite de contrato para TasksClient y ProgressStore
  *.test.ts      node:test; servidor HTTP real sobre socket local/named pipe
```

### Errores y semántica

- Todo fallo de transporte, HTTP, protocolo o ejecutor se lanza como `RuntimeError` con `code` (`http_status`, `not_found`, `conflict`, `transport_failed`, `protocol`, `service_failed`, `sleep_gate`, `step_failed`, `checkpoint_corrupt`, `io_failed`, `closed`, ...). Ningún error incluye `stderr`, variables de entorno ni credenciales.
- `list()` devuelve `[]` solo cuando el servidor responde `{"tasks":[]}`. Un 503, un cuerpo no JSON o un formato desconocido lanzan error.
- `WakeGate.reconcile()` rechaza listas vacías y hallazgos en blanco: una reconciliación vacía no es una respuesta.
- `StepRunner` escribe la marca solo después de que el paso termine bien; un `checkpoint_corrupt` nunca se finge como «sin avance».
- El reloj de pared y el monotónico se comparan juntos: si el primero avanza mucho más que el segundo hubo suspensión; si cambia `boot_id` o el inicio de PID 1 hubo reinicio. En plataformas sin `/proc` (p. ej. Windows) la señal de identidad queda vacía y solo se usa la comparación de relojes.
- Tiempo que no viaja: `Expire` acepta segundos o `"30s"`, `"5m"`, `"1h"` y valida el rango `[1, 3600]`. El heartbeat usa `scheduler` inyectable, de modo que los tests avanzan el tiempo sin dormir.

## Pruebas

```
node --test "packages/sprite-runtime/test/**/*.test.ts"
```

Node 24 no acepta un directorio como argumento de `node --test` (lo intenta cargar como módulo); `test/index.js` es el barril que resuelve el directorio e importa las suites reales, así que `node --test packages/sprite-runtime/test/` también funciona. La forma canónica sigue siendo el glob, que es el `npm test` del paquete. La suite de contrato corre contra el servidor Tasks falso y contra stores en memoria y en archivo temporal; el transporte `node:http` se prueba contra un socket local real (named pipe en Windows).

## Trabajo pendiente para el bulk

Esta entrega cubre services, Tasks API con heartbeat, detección de sueño/despertar, pasos retomables, transporte inyectable y los fakes. Queda fuera:

1. **Lectura del estado real de services tras un cold wake.** Hoy `SpriteServices.get/list` confían en el JSON devuelto por `sprite-env`; no hay reintento ni backoff si el runtime aún está levantando los services. Pendiente: política de reintentos inyectable y un `waitForService(name, predicate)` con `AbortSignal`.
2. **Watch de tareas.** La Tasks API documenta list/get/create/upsert/delete; no se implementó un observador de expiración ni métricas de latido. Hace falta un puerto `TaskEvents` y un adaptador que sondee `/v1/tasks` con el reloj inyectado.
3. **Reconciliación automática «qué cambió mientras dormía».** `WakeGate` exige hallazgos del llamador, pero no los descubre. Integrar con `checkpoints` (diff contra `/.sprite/checkpoints/vN`) y con `temporal-facts` para proponer la respuesta; siempre con aprobación humana antes de reanudar.
4. **Detección de CRIU restore dentro del mismo Sprite.** El `boot_id` sobrevive a un restore; hoy se usa `boot_id` + PID 1. Un restore con PID 1 distinto pero mismo `boot_id` se detecta, pero un restore que conservara ambos pasaría desapercibido. Pendiente: comparar también el start time del propio proceso y el inode de `/proc/self`.
5. **Gateway de connectors como cliente HTTP real.** `gateway.ts` solo construye URLs y cabeceras. El cliente con `fetch`,timeout de 120 s y registro de uso por llamada vive en el paquete `sprites-gateway`; este módulo no lo duplica.
6. **Persistencia de la marca con `node:sqlite`.** `FileProgressStore` escribe JSON atómico con `rename`; para trabajos con miles de pasos conviene un store SQLite sobre el disco persistente del Sprite, pasando la misma suite de contrato.
