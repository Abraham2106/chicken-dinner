# Instrucciones para el agente: olas 2 a 4 de Standing (solo la cuenta A)

Trabajas en `chicken-dinner`, un monorepo TypeScript sin dependencias que corre con Node ≥ 24. Antes de empezar, lee:
- `AGENTS.md`
- `docs/standing/PLAN-PASO-A-REAL.md`, sobre todo las partes 1, 2.6 y 3
- `ESTADO.md`

El objetivo es llevar Standing de dobles a servicios reales **en la cuenta A de Fly**. Todo lo que dependa de la cuenta B queda fuera de esta tarea: el Sprite `billetera`, Link y la prueba T-01 entre cuentas.

## Reglas que no se negocian

1. **No esconder problemas.** Un puerto que no está conectado de verdad se rotula `simulated` en la traza, en el diario y en /proof. En perfil `live` no hay caída silenciosa a un doble: si falta un conector, el arranque aborta y dice qué falta. Lo que no se pueda hacer queda escrito con su razón; nunca un stub que finja funcionar.
2. **Cero dependencias.** Nada de `npm install` ni `npx`. Solo `node:*`, `fetch` y `node:test`, con la sintaxis TypeScript borrable que pide `AGENTS.md`.
3. **Sin secretos.** No hay llaves de socios en el repo, en el Sprite, en variables de entorno ni en logs. Todo pasa por el gateway de Sprites, que adjunta la credencial. Si un dato parece una llave, no lo imprimas.
4. **Sin dinero real, sin la cuenta B, sin Link.** No toques `payments`. No borres Sprites, conectores, índices ni archivos que no hayas creado tú.
5. **Gasto mínimo.** Cada prueba en vivo hace una sola llamada pequeña (ver ola 3). Apify y Jev consumen crédito: corre cada uno una vez por prueba, no en bucle.
6. **Git:** haz commits locales en `main`, uno por ola o subpaso, con la línea `Co-Authored-By` que use la sesión. **No hagas push.** Antes de empezar, revisa `git status`. Si hay cambios sin commit de otra sesión en `standing-host` o `standing-ports`, no los pises: espera a que tengan commit o pregunta.
7. **Gates antes de cada commit** (pega la salida en tu reporte):
   ```
   node scripts/run-all.mjs typecheck
   node scripts/run-all.mjs test
   node packages/standing-demo/src/run.ts
   node scripts/check-encoding.mjs
   ```
   El demo sin red tiene que seguir dando exit 0 con `profile: "offline"`.

## Datos que ya existen

- **CLI de Sprites:** `C:\Users\solan\AppData\Local\Programs\Sprite\sprite.exe`. No está en el PATH de la shell; llámala con la ruta completa.
- **Organización A:** `abraham-solano-parrales`. La sesión de la CLI ya está iniciada.
- **Sprites de la org A:**
  - `anfitrion-1`: el anfitrión. Tiene Node v24.22.1, git 2.53 y 99 GB libres.
  - `anfitrion-2`: la contraparte nueva del demo. No se usa todavía.
  - `web-terminal`: ya existía. No lo toques.
- **Conectores de la org A** (`access_policy: allow_all`):

  | Proveedor | `connection_id` |
  |---|---|
  | box | `CrHv6U8bSsL77jSI2fQF-g` |
  | ollama | `3ot04x_MlZk-2Hh1PfCKNA` |
  | pinecone | `JCztSzdpq-IWDN6eV-67dw` |
  | openrouter | `KylmzeOv5n3g84RxYPhJSQ` |
  | apify | `U8_oxSPbEP_DRdSRSHh1uA` |

- **Rutas reales del gateway**, comprobadas en vivo (PLAN §2.6; el commit `b23ed13` ya corrigió los clientes):
  - Box: la API va por `<conector>/2.0/...` y las subidas por `<conector>/upload/files/content`.
  - Pinecone: el control va en `<conector>/indexes` y los datos en `<conector>/indexes/<nombre>/...`.
  - OpenRouter: `<conector>/v1/...`. El modelo de Jev es `typesafe/jev-router`.
  - Ollama: `<conector>/api/...`. Los modelos son `gpt-oss:120b` y `gpt-oss:20b`. **No** existe `gpt-oss:120b-cloud`.
  - Apify: `<conector>/v2/actors/...`, `/v2/actor-runs/...` y `/v2/datasets/...`. `/v2/store` da 403.
  - Cualquier ruta fuera de la lista del conector responde 403 `endpoint is not supported`. El `usage_snippet` de `GET https://api.sprites.dev/v1/gateway/list`, consultado desde un Sprite, muestra las rutas válidas.
- **Ejecutar un script en un Sprite desde PowerShell:** si pasas el script por la tubería de PowerShell, le agrega BOM y CRLF y se rompe. Usa base64:
  ```powershell
  $raw = [IO.File]::ReadAllText("script.sh") -replace "`r",""
  $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($raw))
  & $sprite exec --no-stdin -o abraham-solano-parrales -s anfitrion-1 -- bash -c "echo $b64 | base64 -d | bash"
  ```
- **Estado del código** (puede tener commit o no; revisa `git log`):
  - `standing-host/src/` tiene `config.ts`, `main.ts` (`serve`, `invite`, `revoke`, `send`), `runtime.ts`, `state.ts` y en `transport.ts` las funciones `createHttpServer` y `createHttpTransport`.
  - `standing-ports` tiene `createFileInvitePort`.
  - `config.ts` hoy **solo** acepta `real` en `invite`.
  - `host.ts:96` fija `Responde` en `simulated`.

## Ola 2 (parte de la cuenta A): anfitrión desplegado

1. **Rotular el transporte:**
   - `createHttpServer` marca el paso `Responde` como `real` solo cuando la petición llegó por la red y no por loopback.
   - `createSimulatedTransport` y `createLocalHttpServer` siguen marcando `simulated`.
   - `trace.origin` sigue siendo el origen más débil de todos los pasos.
   - Con tests.
2. **Desplegar en `anfitrion-1`:**
   - Llevar el repo, sea con `git clone` desde GitHub si está al día o copiando con `sprite exec`. No hagas push para conseguirlo: si GitHub no tiene el commit, copia los archivos.
   - Escribir la configuración `live`/`host`: invite en real, los demás puertos en doble y `stateDir` en el disco del Sprite.
   - Registrar el service en el puerto 8080 (`sprite-env services create`; hay ayuda en `packages/sprite-runtime/src/services.ts`).
3. **URL pública:** `sprite url update --auth public` en `anfitrion-1`. Hazlo solo cuando el servidor ya responda `GET /health` dentro del Sprite.
4. **Prueba desde fuera de Fly:**
   - Desde esta máquina, emite una invitación en el Sprite (`main.ts invite ...`) y manda una petición con `send` o `curl` a la URL pública.
   - Comprueba que no rechaza una invitación válida, que una manipulada da 403 y que un cuerpo de más de 64 KB da 413.
   - Esto **no** es T-01: no hay segunda cuenta. Escríbelo así en el reporte.
5. **Sueño (NFR-03):** con el servidor en reposo, comprueba con `sprite list` o el panel de Fly que el Sprite se duerma, en unos 30 s según la documentación. Si una conexión abierta lo mantiene despierto, corrígelo.

## Ola 3: conectores reales, uno por uno

**Primero el código, sin red y con tests:**
- `config.ts` acepta `"real"` en continuity, judge, journal, worker, reasoner y sleep. Payments sigue limitado a `"double"` en esta tarea.
- Campos nuevos en la configuración:
  - `connectors`: un `connection_id` por proveedor.
  - `pinecone.indexName`
  - `box.folderId`
  - `apify.actors`
  - `ollama.model`
  - `jev.provider` y `jev.model`
- En `live`, el arranque:
  1. Lee `GET /v1/gateway/list` con `listConnectors` de `sprites-gateway`.
  2. Aborta si un puerto en `real` no tiene su conector y muestra `setup_url`.
  3. Rechaza `auth: { kind: 'token' }`.
- Los clientes se construyen en modo gateway y se conectan a los adaptadores de `standing-ports` (tabla en PLAN §1.2).
- Tests con los servidores falsos de cada paquete. Ningún test hace red.

**Después, en vivo y en este orden.** Pasa un puerto a `real`, prueba y haz commit. Si un proveedor falla, vuelve ese puerto a `double`, deja escrito el porqué y sigue con el siguiente.

| Orden | Puerto | Prueba en vivo (una sola) | Criterio |
|---|---|---|---|
| 1 | reasoner → Ollama `gpt-oss:20b` | Una petición con un texto corto | El paso "Piensa" sale con `origin: real` |
| 2 | continuity → Pinecone | `ensureIndex` con el índice `standing-continuity`; luego una petición repetida y una distinta | La repetida no se marca y la distinta sí. **Duda abierta:** si el conector no acepta `/embed` o `namespaces/*/documents/*`, el adaptador tiene que pasar a `/indexes/<n>/vectors/upsert` y `query` con un embedding propio. Decídelo con la respuesta real y documéntalo |
| 3 | journal → Box | Crear **una** carpeta `standing-diario` en la raíz (anota su ID en la configuración) y escribir el diario de una petición | Aparece una línea legible por cambio de W. Confirma o corrige la ruta `/upload/files/content` |
| 4 | judge → Jev por OpenRouter | Un juicio | Devuelve `r` y `fallo`. **Duda abierta:** si `/v1/systemone` da 403 o 404 en el conector, documenta la alternativa (Jev por `/v1/chat/completions` con salida estructurada, o el conector `typesafe` si se agrega). No la implementes sin pedir confirmación |
| 5 | worker → Apify `apify/website-content-crawler` | Un run con `maxCrawlPages: 1`, `maxResults: 1` y `crawlerType: 'http'` sobre una página pequeña | Los datos llegan marcados como no confiables y saneados. Un servicio fuera del catálogo se rechaza |

Después de cada proveedor, el demo sin red tiene que seguir pasando.

## Ola 4: sueño y checkpoints

1. **`standing-host/src/sleep-cycle.ts`:**
   - Usa `WakeGate` o `SleepDetector` de `packages/sprite-runtime` para detectar una congelación.
   - Antes de atender la primera petición tras un despertar, corre `runNight` **una sola vez** y luego `wake()`.
   - El diff contra el último checkpoint va al diario.
   - Un temporizador de inactividad de unos 20 s es opcional; si lo agregas, anótalo como no verificado.
   - Tests con `createManualClockSource`: una congelación de 8 h dispara una consolidación; sin congelación no hay ninguna; nunca dos seguidas.
2. **Adaptador de checkpoints:**
   - `createCheckpointSleepAdapter` sobre `createCheckpointManager({ control: createCliControl(...), files: createLocalFileStore() })`, que usa `sprite-env checkpoints` dentro del Sprite.
   - **No** uses las rutas REST de checkpoints por gateway: no están verificadas.
3. **En vivo en `anfitrion-1`, con `sleep: real`:**
   - T-18: el Sprite se duerme en reposo.
   - Tras despertar, la primera petición deja una línea de consolidación y un checkpoint.
   - T-32: una llamada a un Sprite dormido no falla.
   - **No hagas `restore`**: es destructivo.

## Fuera de esta tarea (no lo hagas)

- La cuenta B, el Sprite `billetera`, Link y el puerto payments.
- T-01 real entre cuentas.
- Dinero real.
- Rotar llaves y cambiar conectores en el dashboard (eso es del usuario).
- Push.
- Borrar recursos.
- FR-14 (`chooseCounterparty`) y PA-03 (parámetros).

## Entrega

Escribe `audit/entregas/olas-2-4.md` con:
- Qué cambió, con los commits.
- Por cada prueba en vivo, el comando y la salida resumida (sin datos sensibles).
- El estado de cada puerto (`real` o `double`) y por qué.
- Las dudas abiertas que se resolvieron y las que no.
- La salida de los gates.

Actualiza además la tabla "Cómo cambia lo que se ve" en `docs/standing/PLAN-PASO-A-REAL.md` y el `ESTADO.md` raíz.
