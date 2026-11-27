# Oleada 1 — prompts y encargos (borrador para aprobar)

## Asignación de modelos
| # | Tarea | Agente / modelo | Por qué |
|---|---|---|---|
| T1 | Kernel + tooling + `core` | Codex `gpt-6-sol` | Es la base de todo; necesita precisión |
| T2 | `llm` + adapters de IA (Anthropic, OpenAI, OpenRouter, Ollama Cloud, Gemini) | Codex `gpt-6-sol` | Integraciones de IA exactas (SSE, tools, usage) |
| T3 | `telemetry` + `kv` | OpenCode `opencode/hy4-flash-free` | Trabajo mecánico y acotado |
| T4 | `tools` (validador JSON Schema) + `web` (fetch seguro, extracción) | OpenCode `opencode/hy4-flash-free` | Trabajo mecánico y acotado |

`gpt-6.2-sol` lo rechaza la cuenta, así que el sustituto para el trabajo duro es `gpt-6-sol`. Probados y operativos: `gpt-6-sol`, `gpt-6-astra`, `gpt-6-luna`, `gpt-5.6-terra`.

## Gates de cada tarea (Silka)
- `verify`: `node --test packages/<p>/test/`
- `accept`: conteo de LoC del paquete ≥ mínimo (one-liner de Node, sin dependencias) + `packages/<p>/src/index.ts` existe.
- `maxRepairs: 4` (si no llega al mínimo o fallan tests, Silka lo devuelve al agente).

## Preámbulo común (va al inicio de los 4 prompts)
> Lee AGENTS.md (en especial la regla 7: CERO DEPENDENCIAS), docs/INFRA-CATALOG.md y docs/CONTEXTO-HACKSGIVING.md. Trabajas en un worktree aislado; otros agentes hacen otros paquetes en paralelo. Escribe SOLO dentro de tu alcance. Tu paquete es autónomo en esta oleada: no importes otros paquetes del monorepo (se cablearán al `core` en la oleada de integración). Cada paquete lleva `package.json` (`"name": "@chicken-dinner/<p>"`, `"type": "module"`, `"private": true`, `"exports": "./src/index.ts"`, sin dependencias), `src/index.ts` como API pública, `test/*.test.ts` con `node:test` y `node:assert/strict`, y `README.md` con ejemplos. Arquitectura hexagonal: primero el **puerto** (interfaces), luego los **adapters**, y un **fake en memoria** del puerto exportado desde `src/testing.ts`. Código real y completo, sin relleno ni duplicación. Ejecuta los tests tú mismo con `node --test packages/<p>/test/` y no termines hasta que pasen y llegues al mínimo de LoC. Al final reporta las LoC por archivo y lo que quedó pendiente.

## T1 — Kernel, tooling y `core` (gpt-6-sol) · mínimo 3 000 LoC en `packages/core`
Alcance: `package.json` raíz, `scripts/**`, `packages/core/**`, `README.md`.
> 1. `package.json` raíz con workspaces `packages/*`, **sin dependencias**, scripts: `test` → `node scripts/test.mjs`, `loc` → `node scripts/loc.mjs`.
> 2. `scripts/test.mjs`: descubre `packages/*/test/**/*.test.ts` y los corre con `node --test`; flag `--package <p>`.
> 3. `scripts/loc.mjs`: cuenta líneas no vacías y no-solo-comentario de `.ts`/`.mjs` en `packages/*/src`, `packages/*/test` y `examples/`; total y desglose por paquete; `--package <p>` y `--min N` (sale con 1 si no llega).
> 4. `packages/core` completo: `CdError` (code, cause, details, serialización), `Result<T,E>` con helpers (map, andThen, unwrap, all, fromPromise), ids (ULID monotónico propio), `Clock` real y fake controlable, `Logger` estructurado (niveles, child loggers, sinks consola/JSON/memoria, redacción de secretos), `EventBus` tipado (on/off/once/wildcard/async handlers con aislamiento de errores), `retry` con backoff exponencial + jitter + `AbortSignal` + predicado de reintento, utilidades de cancelación (timeout, `AbortSignal.any`, deadlines), `ConfigLoader` (env + objeto + archivo JSON, validación con mini-esquema propio, valores secretos), `PluginRegistry` genérico con dependencias y orden topológico, `Scheduler` (intervalos + cron de 5 campos con parser propio y cálculo de próxima ejecución), streams (líneas, tee, colectar, limitar), hashing SHA-256/HMAC y encoding hex/base64/base64url, `Semaphore`/`Mutex`/`RateLimiter` (token bucket), `LRUCache` con TTL, utilidades de tiempo/duración (`"5m"` → ms).
> Puedes consultar como referencia, sin copiar a ciegas, el intento previo en la rama `silka/tk-3abd92ff` (`git show silka/tk-3abd92ff:packages/core/src/...`); usaba vitest y hay que migrarlo a `node:test`.

## T2 — `llm` + adapters de IA (gpt-6-sol) · mínimo 5 000 LoC en `packages/llm`
Alcance: `packages/llm/**`.
> Puerto `LlmClient`: `chat(request)` y `stream(request)` → eventos (`text-delta`, `tool-call-start/delta/end`, `usage`, `finish`), mensajes con roles system/user/assistant/tool, contenido multimodal (texto + imagen base64/URL), definición de tools con JSON Schema, `toolChoice`, `temperature`, `maxTokens`, `stop`, metadatos de **uso de tokens** (input, output, cache read/write) y razón de fin normalizados.
> Transporte HTTP inyectable (`fetch` por defecto) con dos modos: **directo** (API key en header) y **gateway de Sprites** (`https://api.sprites.dev/v1/gateway/<provider>/<connection_id>/<path>`, sin Authorization).
> Parser SSE propio y robusto (eventos multilínea, comentarios, reconexión no necesaria, `[DONE]`), parser de NDJSON para Ollama.
> Adapters, cada uno guiado por su documentación oficial (cita la URL): **Anthropic** Messages API (`/v1/messages`, `anthropic-version`, bloques `tool_use`/`tool_result`, streaming de eventos `content_block_*`), **OpenAI** Chat Completions (tool_calls con deltas por índice), **OpenRouter** (compatible OpenAI + headers propios), **Ollama Cloud** (`/api/chat`, streaming NDJSON, tools), **Gemini** (`generateContent`/`streamGenerateContent`, `functionCall`/`functionResponse`).
> `ModelRouter`: elegir proveedor por alias de modelo, fallback ordenado ante errores reintentables, presupuesto de tokens por request y conteo acumulado. Errores tipados (`rate_limited`, `context_length`, `auth`, `server`, `invalid_request`) con reintento y backoff respetando `retry-after`.
> Tests: un servidor HTTP falso con `node:http` por proveedor que reproduce respuestas y streams reales de la documentación; cubre texto, tools, streaming con tool calls partidas, errores y uso de tokens. Fake en memoria del puerto en `src/testing.ts`.

## T3 — `telemetry` (hy4-flash-free) · mínimo 2 500 LoC
Alcance: `packages/telemetry/**`. (`kv` se lo llevó el agente Haiku con un diseño moderno estilo Deno KV.)
> **telemetry**: contadores, gauges e histogramas con etiquetas; exportador de texto Prometheus; trazas con spans anidados (ids, atributos, eventos, duración) y propagación por `AsyncLocalStorage`; **TokenMeter** (registra tokens por modelo, proveedor, tool y corrida) y **CostLedger** (tabla de precios configurable por modelo en USD por millón de tokens, costo por corrida, totales y reporte en JSON y Markdown).
> **kv**: puerto `KvStore` (get, set con TTL, delete, has, list por prefijo con paginación, operaciones atómicas `incr` y compare-and-set, transacción por lotes). Adapters: memoria, archivo JSON con escritura atómica (temp + rename) y bloqueo, **`node:sqlite`** (tabla con expiración y limpieza perezosa), y **Upstash Redis REST** (cliente por `fetch` según su documentación). Suite de contrato compartida que los 4 adapters pasan (Upstash contra servidor falso).

## T4 — `tools` + `web` (hy4-flash-free) · mínimo 1 500 LoC cada uno
Alcance: `packages/tools/**`, `packages/web/**`.
> **tools**: validador **JSON Schema** propio (draft 2020-12, subconjunto: type, properties, required, additionalProperties, items, enum, const, minimum/maximum, minLength/maxLength, pattern, oneOf/anyOf/allOf, $ref local, format email/uri/date-time) con errores por ruta; `ToolRegistry` (registrar, listar, exportar definiciones a formato LLM), ejecución con validación de entrada y salida, timeout, cancelación y resultados como `{ok, value | error}`; builder tipado de esquemas.
> **web**: `safeFetch` con guardia **SSRF** (resuelve DNS con `node:dns` y bloquea loopback, rangos privados, link-local y metadata 169.254.169.254, también tras redirecciones), límite de tamaño y tiempo, reintentos; extracción de texto legible desde HTML con tokenizador propio (quita scripts/estilos, conserva títulos, enlaces y tablas como Markdown); parser de `robots.txt`; cliente de **Firecrawl** guiado por su documentación (scrape/crawl) con transporte inyectable (directo o gateway de Sprites).

## Lo que NO cambia
- Las tareas de la oleada 0 que siguen abiertas (sprites-api, fly-api, docvcs-engine) se migrarán a `node:test` en una oleada posterior con un prompt de "convertir y completar" (no se pierde su código).
- Cuando vuelva la red: tarea de integración que agrega `typescript` como devDependency, corre `tsc` en todo el monorepo y cablea los paquetes al `core`.
