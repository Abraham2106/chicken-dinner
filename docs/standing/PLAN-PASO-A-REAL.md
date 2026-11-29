# Plan: de prototipo simulado a Standing con servicios reales

Fecha: 28 nov 2026. Punto de partida: `main` con el prototipo local sin red descrito en [ESTADO.md](../../ESTADO.md).

El documento tiene tres partes:

1. **Implementación** de las piezas que no existen: el adaptador real de Invite, el arranque, el transporte entre Sprites, la persistencia y el sueño. También el cálculo de orígenes y los tres arreglos pendientes que bloquean el paso a real.
2. **Activación**: las cuentas, los conectores, la configuración y los enlaces que hacen falta para encender cada servicio.
3. **Transición**: el orden en que cada puerto pasa del doble al servicio real, con su prueba, su criterio de salida y cómo volver atrás.

Regla que rige todo el plan: un puerto que no está conectado de verdad dice `simulated` en la traza, en el diario y en /proof. Nunca hay caída silenciosa a un doble. Si el perfil `live` pide un servicio que no responde, el arranque falla y dice qué falta.

---

## Parte 1. Implementación de lo que falta

### 1.0 Arreglos previos (antes de conectar nada real)

| Hallazgo | Qué se hace | Por qué antes de lo real |
|---|---|---|
| H-035 | El juez evalúa el resultado saneado del worker, no el texto del reasoner (`standing-host/src/host.ts`, paso "Evalúa") | Con Jev real, un texto inyectado por Apify podría mover el juicio y por lo tanto W |
| H-049 | `Object.hasOwn` al leer el catálogo de servicios (`standing-host`, `standing-ports/src/worker.ts`) | Con Apify real, un servicio no catalogado no debe pasar por herencia del prototipo |
| H-064 | Normalizar rutas en `scripts/check-encoding.mjs` | El chequeo debe dar lo mismo en Windows y en el Linux del Sprite |

**Listo cuando:** cada arreglo tiene su test de regresión, y `node scripts/run-all.mjs test` y el demo pasan.

### 1.1 Orígenes calculados, no fijos

**Problema.** `host.ts` fija `origin: 'simulated'` en la traza y en tres pasos ("Elige nivel", "Paga" sin monto y "Responde"). `transport.ts` pisa todos los orígenes con `simulated`.

**Cambio:**
- El origen de un paso de código puro, como el nivel, el tope o la decisión de pago, es el del dato que lo alimenta. Por ejemplo, el nivel hereda el origen del lazo y de la continuidad.
- El origen de "Responde" lo pone el transporte: `real` solo si la petición cruzó HTTP entre Sprites; `simulated` si fue en proceso o por loopback.
- `trace.origin` toma el valor más débil de todos los pasos, en este orden: simulated, luego seeded, luego real.
- `createSimulatedTransport` y el servidor local siguen marcando `simulated`. Eso es correcto, así que no se tocan.

**Tests:**
- Una traza con todos los puertos dobles da `simulated`.
- Una traza con un solo puerto `seeded` da `seeded`.
- Una traza con todos los puertos `real` y un transporte real da `real`.

**Archivos:** `standing-host/src/host.ts`, `standing-host/src/transport.ts` y sus tests.

### 1.2 Arranque (composition root)

**Qué es.** El único lugar que crea los clientes reales y los conecta a los puertos. Hoy solo existe `standing-demo/src/run.ts`, y ese archivo usa solo dobles.

**Archivos nuevos:**
- `packages/standing-host/src/config.ts`: carga y valida la configuración.
- `packages/standing-host/src/main.ts`: arma el host o la billetera y levanta el servidor.
- `standing.config.example.json` en la raíz, con valores de ejemplo y sin secretos.

**Forma de la configuración** (archivo JSON en el disco del Sprite, nunca en git):

```json
{
  "profile": "live",
  "role": "host",
  "agent": { "ownerId": "cuenta-a", "agentId": "anfitrion-libros" },
  "stateDir": "/standing/state",
  "listen": { "port": 8080 },
  "hostUrl": null,
  "ports": {
    "invite": "real",
    "continuity": "real",
    "judge": "real",
    "journal": "real",
    "worker": "real",
    "reasoner": "real",
    "payments": "double",
    "sleep": "real"
  },
  "connectors": {
    "pinecone": "<connection_id>",
    "typesafe": "<connection_id>",
    "box": "<connection_id>",
    "apify": "<connection_id>",
    "ollama": "<connection_id>",
    "link": null
  },
  "pinecone": { "indexName": "standing-continuity" },
  "jev": { "provider": "typesafe", "model": "jev-latest" },
  "ollama": { "model": "gpt-oss:120b-cloud" },
  "box": { "folderId": "<id de carpeta>" },
  "apify": { "actors": { "<servicio>": "apify/website-content-crawler" } },
  "link": { "test": true },
  "params": "docs/standing/params.json"
}
```

**Reglas del arranque:**
- `profile: "offline"` arma exactamente lo que arma hoy el demo, con todos los puertos en doble. Así la ruta sin red sigue siendo reproducible (NFR-02).
- `profile: "live"` arranca así:
  1. Llama a `GET https://api.sprites.dev/v1/gateway/list` con `listConnectors` de `sprites-gateway`.
  2. Compara lo que devuelve con `connectors`.
  3. Si un puerto en `real` no tiene conector listo, aborta y muestra el `setup_url` o el `request_scopes_url` que devolvió el gateway.
- Cada puerto se puede poner en `"double"` por separado. Eso es lo que permite la transición de a un puerto por vez de la parte 3. Un puerto en `double` queda rotulado `simulated` en todas partes.
- `link.test` vale `true` por defecto. Pasarlo a `false` exige además `"allowRealMoney": true` en la configuración, y el arranque lo escribe en el diario.
- En `live` no se acepta ningún `auth: { kind: 'token' }`: todos los clientes van en modo gateway. Es la condición de NFR-01 y H-022.
- El arranque corre después la prueba de vida de `sprite-rebuild` (`probeConnectors`): una ruta inocua debe responder 2xx y una prohibida, 403. El reporte queda en `stateDir`.

**Constructores ya disponibles** (no hay que escribirlos):

| Puerto | Cliente | Adaptador |
|---|---|---|
| Payments | `createLinkPayments({ executor: createGatewayExecutor({ connectionId }) })` | `createLinkPaymentsAdapter(client, test)` |
| Continuity | `createPineconeClient({ auth: { kind: 'gateway', connectionId }, indexName })` | `createPineconeContinuityAdapter` |
| Judge | `createJevClient({ provider, auth: { kind: 'gateway', connectionId }, model })` | `createJevJudgeAdapter` |
| Journal | `createBoxClient({ auth: { kind: 'gateway', connectionId } })` | `createBoxJournalAdapter(client, folderId)` |
| Worker | `createApifyClient({ auth: { kind: 'gateway', connectionId } })` | `createApifyWorkerAdapter(client, actorIds)` |
| Reasoner | `createClient({ auth: { kind: 'gateway', connectionId } })` (ollama-cloud) | `createOllamaReasonerAdapter(client, model)` |
| Sleep | `createCheckpointManager({ control: createCliControl(...), files: createLocalFileStore() })` | `createCheckpointSleepAdapter` |
| Invite | **no existe**, ver 1.3 | — |

**Tests:**
- La configuración se valida, y una inválida da un error que nombra el campo.
- `offline` produce la misma traza que el demo actual.
- `live` con un conector faltante aborta y muestra el `setup_url`. Se prueba con el servidor falso de `sprites-gateway/testing`.
- `live` con `auth` de tipo token se rechaza.
- Ningún test hace red.

### 1.3 Adaptador real de Invite

**Qué falta.** `createMemoryInvitePort` guarda las invitaciones en un `Map` y usa un secreto aleatorio por proceso, o el fijo `Buffer.alloc(32, 7)` en el demo. Un reinicio o un despertar en frío invalida todas las invitaciones.

**Diseño: `createFileInvitePort({ stateDir })` en `standing-ports/src/invite.ts`:**
- Secreto HMAC de 32 bytes. Se genera en el primer arranque y se guarda en `stateDir/invite.key` con modo 0600. Es la llave propia del anfitrión, no la llave de un socio, así que no choca con T-22. Aun así, el informe de T-22 debe mencionarla.
- Invitaciones en `stateDir/invites.json`, guardadas con escritura atómica (ver 1.5).
- Origen `real`.
- `revoke(token)` nuevo: un dueño puede retirar una invitación.
- Emisión por línea de comandos en el Sprite del anfitrión:

  ```
  sprite exec -- node packages/standing-host/src/main.ts invite --agent <ownerId>/<agentId> --services <s> --cap 20 --days 7
  ```

  El token se entrega al otro dueño fuera de banda.
- Mismos motivos de rechazo que hoy: `unknown`, `expired`, `wrong-service` y `tampered`, y se agrega `revoked`.

**Tests:**
- Una invitación emitida sobrevive a recrear el puerto con el mismo `stateDir`.
- Un token firmado con otro secreto da `tampered`.
- Una invitación revocada da `revoked`.
- El archivo de la llave no aparece en ningún log ni traza.

### 1.4 Transporte entre Sprites

**Topología** (ADR-013, propuesta y por confirmar con T-01): solo el anfitrión tiene URL pública. Los visitantes le hablan por HTTPS con su invitación.

**Lado anfitrión: `createHttpServer(host, { port: 8080 })` en `standing-host/src/transport.ts`:**
- Escucha en `0.0.0.0:8080`. Según la documentación de Sprites, la URL del Sprite enruta al puerto 8080.
- Rutas: `POST /request` y `GET /health`.
- La invitación viaja en `Authorization: Bearer <token>`, ya no en el cuerpo, para que no quede en logs de cuerpo.
- `connection: close` y `keepAliveTimeout = 0`. Una conexión TCP abierta cuenta como actividad y no deja dormir al Sprite (NFR-03).
- Límite de cuerpo de 64 KB, como hoy, y un límite de peticiones por invitación.
- No se reutiliza `createLocalHttpServer`: ese sigue atado a 127.0.0.1 y rotulado `simulated` para los tests.

**Lado visitante: `createHttpTransport({ hostUrl, timeoutMs })`:**
- `fetch` al `hostUrl`, con un tiempo de espera holgado para el despertar en frío (1 a 2 s según la documentación) y un reintento ante un error de red (T-32).
- Marca `Responde` como `real` solo si `hostUrl` no es loopback.

**En el Sprite anfitrión:**
- Se registra como service con `sprite-env services create`. Ya hay ayuda para esto en `sprite-runtime/src/services.ts`.
- La URL se hace pública con `sprite url update --auth public`. Lo hace una persona.

**Tests:**
- Un servidor en loopback con un cliente real da una traza completa con `Responde = simulated`.
- Un token en el cuerpo y no en la cabecera se rechaza.
- Un cuerpo de más de 64 KB da 413.
- El cliente reintenta una vez ante `ECONNRESET` y no reintenta ante un 4xx.

### 1.5 Persistencia en el disco del Sprite

**Qué falta.** Hoy `BondStore` (con su `snapshot()` y `restore()`), `WalletSnapshot`, las invitaciones y los ids conocidos de continuidad viven en memoria. El disco del Sprite persiste entre sueños; la memoria no.

**Diseño: `createFileStateStore(stateDir)` en `standing-host/src/state.ts`:**

| Archivo | Contenido | Cuándo se escribe |
|---|---|---|
| `bonds.json` | `BondStore.snapshot()`, que guarda eventos y podados, nunca W | Después de cada `handleRequest` y de cada `runNight` |
| `wallet.json` | `wallet.snapshot()`: compras aprobadas y `approvalRequired` (H-058) | Después de cada pago o aprendizaje de la billetera |
| `invites.json`, `invite.key` | Ver 1.3 | Al emitir o revocar |
| `continuity-ids.json` | Ids recordados por relación (hoy un `Map` en el adaptador Pinecone) | Después de `remember` |
| `spend-ledger.json` | Cupos locales de Link (README de link-payments, punto 3) | Después de cada aprobación |

**Reglas:**
- Escritura atómica: se escribe un archivo temporal y después se renombra, para que un apagado a mitad no deje JSON roto.
- La respuesta HTTP sale solo después de escribir el estado. No hay ventana en la que un despertar pierda un evento ya respondido.
- Al arrancar, `main.ts` restaura todo. Si un archivo está corrupto, aborta con el nombre del archivo. No arranca con estado vacío en silencio.
- Los W nunca se guardan: se recalculan por replay (NFR-09 y T-24).

**Tests:**
- Recorrido de guardar, crear el host de nuevo y restaurar: la misma W y el mismo nivel.
- Un archivo truncado da un error explícito.
- La sonda H-058, aprobación tras una marca de continuidad, sobrevive a un reinicio real del proceso.

### 1.6 Sueño: `runNight` y `wake` conectados

**Lo que dice la plataforma** (documentación de ciclo de vida, revisada hoy):
- El Sprite pasa a *warm* tras unos 30 s sin actividad y a *cold* más tarde.
- Mientras duerme no corre ningún proceso.
- Cuentan como actividad los comandos, las sesiones con salida, las conexiones TCP abiertas y los services atendiendo tráfico.

Por eso la consolidación no puede ser "de noche": tiene que correr al despertar o justo antes de dormir (SUP-08).

**Diseño: `createSleepCycle` en `standing-host/src/sleep-cycle.ts`:**
- **Al despertar (ruta confiable):** usa `WakeGate` y `SleepDetector` de `sprite-runtime`, que detectan la congelación comparando el reloj de pared con el monotónico. Si pasó más que el umbral, antes de atender la primera petición corre `runNight` con el tiempo transcurrido y después `wake()` para calcular el diff contra el último checkpoint. El diff va al diario.
- **Antes de dormir (oportunista):** un temporizador de inactividad, de unos 20 s sin peticiones y por debajo de los 30 s, corre `runNight` y deja el checkpoint. Que el temporizador alcance a disparar antes de la suspensión **no está verificado**: si no dispara, la ruta del despertar cubre el caso.
- **Checkpoints:** el adaptador usa el control por línea de comandos (`sprite-env checkpoints create|list` dentro del Sprite, `checkpoints/src/cli.ts`), no las rutas del gateway. Las rutas REST de checkpoints por gateway son supuestos no verificados (README de checkpoints, punto 2).
- **Mientras trabaja:** no se usa la Tasks API para mantener despierto al Sprite. Solo se usa durante un trabajo largo de Apify, con heartbeat, y se borra al terminar.

**Tests:**
- Con `createManualClockSource` se simula una congelación de 8 h: la primera petición después dispara `runNight` una sola vez y el diario recibe las líneas de olvido.
- Sin congelación no hay consolidación.
- El temporizador de inactividad no corre dos veces seguidas sin peticiones de por medio.

### 1.7 Orden de construcción

```
1.0 arreglos ─┐
1.1 orígenes ─┼─> 1.2 arranque ─┬─> 1.3 invite ─┐
              │                 ├─> 1.5 persistencia ─┼─> 1.6 sueño
              │                 └─> 1.4 transporte ───┘
```

1.3, 1.4 y 1.5 se pueden hacer en paralelo, cada uno con archivos exclusivos. 1.6 depende de 1.5. Todo esto se construye y se prueba **sin red**, con los fakes que ya existen. Solo la parte 3 toca servicios reales.

---

## Parte 2. Qué hay que activar (cuentas, conectores, configuración y enlaces)

### 2.1 Acciones humanas (Claude no las hace)

Crear cuentas, iniciar sesión, cargar llaves en los dashboards, aceptar términos y hacer pública una URL son acciones tuyas. El código solo lee los `connection_id` que resulten.

| # | Acción | Dónde | Resultado que se copia a la configuración |
|---|---|---|---|
| 1 | Dos cuentas u organizaciones de Fly con acceso a Sprites (FR-19 pide dos cuentas) | fly.io | Nombre de cada org |
| 2 | Instalar la CLI `sprite` y hacer `sprite login` en cada cuenta | [Quickstart](https://docs.fly.io/sprites/quickstart.md) | — |
| 3 | Crear tres Sprites. Propuesta: cuenta A tiene `anfitrion-1` y `anfitrion-2` (la contraparte nueva del demo); cuenta B tiene `billetera` | `sprite create` ([comandos](https://docs.fly.io/sprites/cli/commands.md)) | Nombre de cada Sprite |
| 4 | Hacer pública solo la URL de `anfitrion-1`, y de `anfitrion-2` si el demo lo necesita | `sprite url update --auth public` | `hostUrl` en la configuración de `billetera` |
| 5 | Crear los conectores en cada org. Dashboard: organización, luego Connectors, luego Add connection | [Connectors](https://docs.fly.io/sprites/concepts/connectors) | `connection_id` de cada uno (tabla 2.2) |
| 6 | En Box: crear la carpeta del diario | Box web | `box.folderId` |
| 7 | En Apify: elegir el Actor del servicio (PA-01) | [Apify Store](https://apify.com/apify/website-content-crawler) | `apify.actors` |
| 8 | Decidir los parámetros (PA-03) y escribirlos en `params.json` | Repo | `params` |
| 9 | Copiar la configuración al Sprite y comprobar con `curl -s https://api.sprites.dev/v1/gateway/list` desde dentro del Sprite | `sprite exec` / `sprite console` | — |

### 2.2 Conectores por cuenta

Las credenciales viven en la organización y el gateway las adjunta. Por eso cada cuenta necesita sus propios conectores.

| Servicio | Proveedor en el gateway | Cuenta A (anfitriones) | Cuenta B (billetera) | Para qué | Configuración extra |
|---|---|---|---|---|---|
| Pinecone | `pinecone` | sí | no | Continuidad (FR-08) | `pinecone.indexName`. `ensureIndex` lo crea si no existe |
| Jev (System One) | `typesafe` (o `openrouter`/`ollama`) | sí | no | Juicio (FR-09) | `jev.provider`, `jev.model` |
| Box | `box` | sí | sí | Diario y correcciones (FR-10, FR-11) | `box.folderId` en cada cuenta |
| Apify | `apify` | sí | no | Servicio que se vende (FR-15) | `apify.actors` |
| Ollama Cloud | `ollama` | sí | no | Razonamiento (FR-16) | `ollama.model` |
| Link Agent Payments | `link` | no | sí | Primera compra (FR-06) | `link.test: true` |

Los nombres de proveedor `typesafe`, `openrouter`, `ollama` y `gemini` para Jev son supuestos del README de `jev`. Hay que confirmarlos con `/v1/gateway/list`.

### 2.3 Variables de entorno y secretos

- **Llaves de socios en el Sprite: ninguna.** Ni variables de entorno ni archivos (NFR-01, T-22). En `live`, el arranque rechaza `auth: token`.
- **Única llave en disco:** `stateDir/invite.key`, el HMAC propio del anfitrión, con modo 0600.
- **Variable de entorno opcional:** `STANDING_CONFIG=/standing/standing.config.json`, la ruta a la configuración.

### 2.4 Enlaces de referencia

Los quince enlaces se abrieron hoy (28 nov 2026) y todos respondieron 200. Lo que dice cada uno se resume en la columna de la derecha.

| Tema | Enlace | Lo relevante |
|---|---|---|
| Conectores y gateway | https://docs.fly.io/sprites/concepts/connectors | Formato `/v1/gateway/<provider>/<connection_id>/<path>`, sin `Authorization`; acceso denegado por defecto; `/v1/gateway/list` muestra conectados y `setup_url` |
| Link Agent Payments | https://docs.fly.io/sprites/concepts/link-agent-payments | **Hay modo de prueba** (`--test`, tarjeta que no cobra), lo que responde PA-13. Límites de USD 500 por solicitud, USD 500 por día y USD 20 000 en 30 días |
| Checkpoints | https://docs.fly.io/sprites/concepts/checkpoints | `sprite checkpoint create/list/restore`. Dentro del Sprite, `sprite-env checkpoints ...`. El restore es destructivo y asíncrono |
| Ciclo de vida | https://docs.fly.io/sprites/concepts/lifecycle.md | Pasa a *warm* tras unos 30 s inactivo (despierta en 100–500 ms) y luego a *cold* (despierta en 1–2 s); qué cuenta como actividad |
| Services | https://docs.fly.io/sprites/concepts/services.md | La URL va al puerto 8080 por defecto (o al de `--http-port`). Un service quieto no mantiene despierto al Sprite |
| Mantener despierto | https://docs.fly.io/sprites/keeping-sprites-running.md | Tasks API en `/.sprite/api.sock`, máximo 1 h por tarea, con heartbeat |
| Quickstart | https://docs.fly.io/sprites/quickstart.md | CLI, login, `create`, `exec`, URL pública |
| CLI | https://docs.fly.io/sprites/cli/commands.md | Referencia completa, incluido `sprite url update --auth` |
| Ollama en Sprites | https://ollama.com/blog/fly-io-sprites | Conector `ollama` del gateway |
| Ollama chat | https://docs.ollama.com/api/chat | `POST /api/chat` |
| Jev / System One | https://docs.typesafe.ai/api/system-one.md | `POST /v1/systemone` |
| Pinecone auth | https://docs.pinecone.io/reference/api/authentication | Cabecera `Api-Key`, que pone el gateway |
| Apify API | https://docs.apify.com/api/v2 | Runs, datasets y errores |
| Actor por defecto | https://apify.com/apify/website-content-crawler | Candidato a PA-01; el preset del repo limita páginas |
| Box auth | https://developer.box.com/guides/authentication | OAuth, CCG o JWT. Lo configura el conector, no el código |

### 2.5 Supuestos que se confirman en vivo, no antes

| Supuesto | Dónde está | Cómo se confirma |
|---|---|---|
| Sufijos del gateway de Box (`/2.0` frente a `/api/2.0` para subidas), H-016 | `box/src/transport.ts` | Gateway Playground del conector Box; prueba de humo de la etapa 4 |
| Segmentación `/control`, `/inference` y `/data/<host>` de Pinecone bajo el gateway | `pinecone/src/request.ts` | Prueba de humo de Continuity |
| Nombres de proveedor de Jev en el gateway | README de `jev` | `/v1/gateway/list` |
| El campo `test` en el cuerpo REST de Link equivale al `--test` de la CLI | `link-payments` | T-02 con `test: true`; la tarjeta debe venir marcada como de prueba |
| Rutas REST de checkpoints por gateway | `checkpoints/src/gateway.ts` | No se usan: el plan usa la CLI |
| Dos Sprites de cuentas distintas se hablan con una sola URL pública (SUP-02) | ADR-013 | T-01 |
| El temporizador de inactividad dispara antes de la suspensión | 1.6 | Observación en T-18 |

### 2.6 Prueba de humo de los conectores de la cuenta A (28 nov 2026)

Se hizo desde `anfitrion-1` (org `abraham-solano-parrales`), solo con lecturas que no gastan créditos. Las rutas que sirven salen de los `usage_snippet` de `/v1/gateway/list` y de las respuestas reales. Cada conector acepta solo una lista cerrada de endpoints; cualquier otro responde 403 `endpoint is not supported by the <X> connector`.

| Conector | Ruta que funciona | Lo que usa el código hoy | Qué hay que cambiar |
|---|---|---|---|
| Box | `/2.0/folders/0` → 200. Subida: `/upload/files/content` (según el snippet) | API `/2.0` ✔; subida `/api/2.0` ✘ | `box/src/transport.ts`: `uploadBase` en modo gateway pasa a `${base}/upload`. H-016 queda resuelto con este dato |
| Pinecone | `/indexes` → 200 (`{"indexes":[]}`). Datos: `/indexes/<nombre>/vectors/...` | `/control`, `/inference` y `/data/<host>` → 403 | `pinecone/src/request.ts`: el plano de control va en la raíz y los datos por nombre de índice. Falta confirmar qué rutas de inference y de búsqueda integrada acepta el conector |
| OpenRouter | `/v1/models` → 200; existe el modelo `typesafe/jev-router`. El snippet solo muestra `/v1/chat/completions` | `gatewaySystemOnePath: '/api/v1/systemone'` → el prefijo `/api` da 404 | `jev/src/transport.ts`: quitar `/api`. Falta confirmar si el conector acepta `/v1/systemone` o solo chat completions. Esa prueba consume crédito y no se hizo |
| Ollama | `/api/tags` → 200; modelos `gpt-oss:120b` y `gpt-oss:20b` | El adaptador usa por defecto `gpt-oss:120b-cloud` | Poner `ollama.model: "gpt-oss:120b"` en la configuración |
| Apify | `/v2/actors?limit=1` → 200 | `/v2/actors/...`, `/v2/actor-runs/...` y `/v2/datasets/...` ✔. `/v2/store` → 403 | Nada para Standing. `selection.ts` (búsqueda en el Store) no funciona por el gateway |

Los cinco conectores tienen `access_policy: allow_all`.

---

## Parte 3. Transición de simulado a real

### Principios

1. **Un puerto por vez.** Cada paso cambia un `"double"` por `"real"` en la configuración. Nada más.
2. **Cada paso tiene una prueba de humo, un criterio de salida y una vuelta atrás.** La vuelta atrás es poner el puerto en `"double"` otra vez. El rótulo vuelve a `simulated` en la traza, el diario y /proof.
3. **El perfil `offline` no se rompe nunca.** Después de cada etapa se corren `node scripts/run-all.mjs test` y el demo sin red.
4. **Primero lo riesgoso y barato, después lo caro.** Así lo ordena la matriz de riesgos (R-07 y R-09 en la primera hora).
5. **Sin dinero real.** Link queda en `test: true` hasta que lo decidas tú, por escrito.

### Etapas

| Etapa | Qué pasa | Requisito | Prueba / criterio de salida | Vuelta atrás |
|---|---|---|---|---|
| **0. Línea base** | Se congela el estado actual | — | `run-all typecheck`, `run-all test` y el demo con exit 0 se guardan en `audit/` | — |
| **1. Construcción sin red** | Parte 1 completa (1.0 a 1.6) | — | Tests nuevos en verde; `profile: offline` produce la misma traza que el demo de hoy | Revertir commits |
| **2. Cuentas y conectores** | Parte 2.1 completa | Acciones humanas | `/v1/gateway/list` desde cada Sprite muestra los conectores de la tabla 2.2 como conectados | — |
| **3. T-01: comunicación entre cuentas** | `anfitrion-1` (cuenta A) en `live` con todos los puertos en `double` salvo el transporte; `billetera` (cuenta B) le envía una petición | FR-19, R-07 | La traza llega con `Responde = real` y el resto `simulated`. **Si falla, se elige el plan B de ADR-013 antes de seguir** | Volver a loopback |
| **4a. Reasoner → Ollama** | `reasoner: real` | FR-16, T-21 | Paso "Piensa" con `origin: real`; la respuesta llega dentro del tiempo de espera | `double` |
| **4b. Continuity → Pinecone** | `continuity: real` | FR-08, T-10/T-11 | `ensureIndex` crea el índice; una petición repetida no se marca y una distinta sí; los ids sobreviven a un reinicio | `double` |
| **4c. Journal → Box** | `journal: real` en las dos cuentas | FR-10, T-14, H-016 | Aparece una línea legible en la carpeta de Box por cada cambio de W, con causa y etiqueta; una corrección `REVERTIR` escrita a mano se aplica (T-15) | `double` |
| **4d. Judge → Jev** | `judge: real`, solo después de H-035 | FR-09, T-13, H-025 | Devuelve `r` y `fallo`; la falta de justificación textual queda escrita en el diario como tal (H-025 sigue abierto); el control de inyección de /proof no mueve el juicio | `double` (o los juicios grabados) |
| **4e. Worker → Apify** | `worker: real`, solo después de H-049 | FR-15, PA-01 | Corre el Actor con tope de páginas; los datos salen marcados como no confiables; un servicio no catalogado se rechaza | `double` |
| **4f. Payments → Link (prueba)** | `payments: real`, `link.test: true` | FR-06, T-02, R-09 | Llega una solicitud de aprobación al dueño de la cuenta B; tras aprobar, la tarjeta es de prueba y no cobra; el rótulo sigue `simulated` (`test:true` = simulado, H-051); los pagos dentro del tope siguen siendo registro simulado (ADR-015) | `double` |
| **4g. Sleep → checkpoints** | `sleep: real` con 1.6 activo | FR-12, FR-13, T-16–T-18 | En reposo el Sprite duerme en unos 30 s (T-18); al despertar corre `runNight` una vez, deja el checkpoint y el diff va al diario | `double` |
| **5. Recorrido completo** | Tres Sprites y dos cuentas, todos los puertos en `real` (Link en prueba) | FR-19, T-22, T-32, T-28 | T-22: ninguna llave de socio en el disco ni en el entorno. T-32: una llamada a un Sprite dormido no falla. T-28: el uso de Fly antes y después queda dentro del plan. /proof regenerado con rótulos reales, sin `simulated` salvo Link y los pagos dentro del tope | Puertos a `double` uno por uno |
| **6. Dinero real (opcional)** | `link.test: false` + `allowRealMoney: true` | PA-13 | **Solo con tu decisión explícita**, el monto mínimo y una sola compra | `link.test: true` |

### Cómo cambia lo que se ve

| Pieza | Estado local al cierre de esta entrega | Después de la etapa 5 |
|---|---|---|
| Invitación | `real` en disco en el anfitrión HTTP. `simulated` en el demo | `real`, en disco, sobrevive al sueño |
| Continuidad | `double` en el ejemplo. Gateway integrado y pendiente de prueba con Pinecone | `real`, Pinecone |
| Juicio | `seeded` en el demo y `double` en el ejemplo. Falta verificar System One por OpenRouter | `real`, Jev en vivo |
| Diario | `double` en el ejemplo, persistido localmente. Falta la prueba de escritura en Box | `real`, Box |
| Servicio | `double` en el ejemplo. Gateway integrado con límite de una página y un resultado | `real`, Actor de Apify |
| Razonamiento | `double` en el ejemplo. Gateway integrado con modelo configurable | `real`, Ollama Cloud |
| Primera compra | `simulated` | `simulated` mientras `test:true`; `real` solo en la etapa 6 |
| Pagos dentro del tope | `simulated` (ADR-015) | `simulated`, por diseño |
| Sueño y checkpoints | `double` en el ejemplo. Detección y diff probados con reloj manual. Pendiente la CLI dentro del Sprite | `real`, `sprite-env checkpoints` |
| Transporte | `real` en socket de red y `simulated` en loopback. Evidencia local. Publicación y T-01 pendientes | `real`, HTTPS entre cuentas |
| Historia previa | `seeded`, fixtures | `seeded` en el demo; los Sprites reales empiezan sin historia o con el replay de los fixtures, a decidir |

El [reporte de las olas 2–4](../../audit/entregas/olas-2-4.md) registra los gates y el bloqueo del despliegue en la cuenta A.

### Riesgos de costo que acompañan la transición

- **Sin tope de gasto en el plan (R-08).** La URL pública mantiene despierto al anfitrión mientras haya conexiones TCP abiertas. Por eso el servidor cierra cada conexión (1.4). Antes y después de cada etapa se revisa el uso en el panel de Fly (T-28).
- **Apify cobra por run.** El preset limita páginas, y la etapa 4e corre una sola vez por prueba.
- **Los Sprites se apagan al terminar el demo**, según T-28.

### Lo que este plan no resuelve

- H-025: la API de Jev no devuelve una justificación textual. Se muestra tal cual y no se inventa.
- PA-01 (servicio concreto) y PA-03 (parámetros) siguen siendo decisiones tuyas. El plan solo les da un lugar en la configuración.
- FR-14: usar `chooseCounterparty` en el recorrido real queda como tarea aparte, después de la etapa 5.
- FR-21: los entregables humanos del hackatón.
