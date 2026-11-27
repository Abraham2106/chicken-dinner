# Catálogo de infraestructura (arquitectura hexagonal)

Objetivo: tener **toda la infraestructura** lista antes de decidir el producto. Cada módulo es un paquete independiente del monorepo, pensado para integrarse después en **un solo monolito hexagonal** mediante un composition root. El producto final (cualquiera de las ideas para los jueces) solo escribe dominio y elige adapters.

## Reglas hexagonales
- **Kernel** (`core`): sin I/O, lo usa todo el mundo.
- **Puertos**: interfaces en el paquete de dominio (`<dominio>`). Solo tipos + lógica de aplicación pura.
- **Adapters**: `adapter-<dominio>-<tecnología>`. Implementan un puerto, dependen de él y de su cliente de bajo nivel; nunca al revés.
- **Clientes de bajo nivel** (`*-api`): HTTP/WebSocket tipado de un proveedor, sin conocer los puertos.
- **Delivery**: HTTP, MCP, CLI, UI. Solo hablan con servicios de aplicación.
- **testkit**: fakes en memoria de cada puerto + **suites de contrato** que todo adapter debe pasar.
- Las credenciales nunca viven en la máquina: los adapters de proveedores hablan por el **gateway de connectors de Sprites** (o un transporte HTTP inyectable para usarlos fuera de Sprites).
- Cada paquete: README, tests, mínimo de LoC verificado con `node scripts/loc.mjs --package <p> --min <N>`.

## Inventario

### A. Kernel y plataforma
| # | Paquete | Qué contiene | Mín. LoC |
|---|---|---|---|
| A1 | `core` | errores, Result, ids, clock, logger, event bus, retry/backoff, cancelación, config, plugins, scheduler cron, streams, hashing | 3 000 |
| A2 | `telemetry` | métricas, trazas (spans), **TokenMeter** y **CostLedger** (tokens y $ por corrida, por modelo, por tool) | 1 500 |
| A3 | `composition` | contenedor DI, ciclo de vida de módulos (start/stop), health checks, perfiles de config, carga de adapters por config | 1 200 |
| A4 | `testkit` | fakes de todos los puertos, suites de contrato reutilizables, servidores HTTP/WS falsos, fixtures | 2 500 |

### B. Cómputo (máquinas efímeras y persistentes)
| # | Paquete | Qué contiene | Mín. LoC |
|---|---|---|---|
| B1 | `machine` | puerto Machine/Provider + pool efímero (leases, TTL, reaper), selección de provider | 2 500 |
| B2 | `sprites-api` | cliente REST/WS de Sprites: exec, files, services, checkpoints, url, network policy, **Tasks API (keep-awake)**, gateway, conexiones | 3 500 |
| B3 | `adapter-machine-sprites` | Machine sobre `sprites-api` | 1 500 |
| B4 | `fly-api` | cliente de la Machines API | 3 000 |
| B5 | `adapter-machine-fly` | Machine sobre `fly-api` | 1 200 |
| B6 | `adapter-machine-local` | procesos + directorios sandbox, snapshots de directorio | 1 500 |
| B7 | `timetravel` | servicio de checkpoint/branch/restore de máquinas: explorar N "futuros" y quedarse con el mejor, bitácora que sobrevive al restore | 1 500 |
| B8 | `jobs` | cola de trabajos durable (reintentos, idempotencia, reanudación tras dormir), cron, integración con keep-awake | 2 000 |

### C. Datos y almacenamiento
| # | Paquete | Qué contiene | Mín. LoC |
|---|---|---|---|
| C1 | `docvcs-engine` | motor "git para documentos": objetos, stores, refs, Myers/patience diff, diff3 merge, packs, fsck | 4 500 |
| C2 | `vcs` | repositorio de alto nivel sobre una Machine (working tree remoto), remotos y sync | 2 000 |
| C3 | `blob` | puerto BlobStore | 400 |
| C4 | `adapter-blob-fs`, `adapter-blob-s3` (Tigris/S3 con SigV4 propio), `adapter-blob-box` | | 2 500 |
| C5 | `kv` | puerto KV + adapters memoria, archivo, **node:sqlite**, Upstash Redis (REST) | 2 000 |
| C6 | `sql` | puerto de consulta + introspección de esquema; adapters SQLite, Postgres por HTTP (Neon/Supabase) | 2 000 |
| C7 | `vector` | puerto VectorStore + adapters memoria (coseno), **Pinecone** | 2 000 |

### D. IA
| # | Paquete | Qué contiene | Mín. LoC |
|---|---|---|---|
| D1 | `connectors` | cliente del gateway de Sprites, descubrimiento de connectors, transporte HTTP inyectable | 1 200 |
| D2 | `llm` | puerto LlmClient (chat, tools, streaming, uso de tokens) + **router de modelos** (cambiar de modelo, fallback) | 1 500 |
| D3 | `adapter-llm-*` | Anthropic, OpenAI, OpenRouter, **Ollama Cloud**, Gemini | 3 500 |
| D4 | `embeddings` | puerto + adapters Ollama Cloud, OpenAI, Pinecone inference | 1 200 |
| D5 | `context` | **grounding**: ingesta, chunkers (código, markdown, conversaciones), índice, recuperación híbrida, presupuesto de contexto, **citas**, capa semántica ("cuál vista es la oficial") | 3 500 |
| D6 | `tools` | registro de tools, validación JSON Schema propia, ejecución con timeouts | 1 500 |
| D7 | `agent` | runtime del agente: loop, memoria persistente, planificación, usa llm/tools/context | 2 500 |
| D8 | `policy` | presupuestos de gasto/tokens, allowlists, guardia SSRF, aprobaciones humanas | 1 500 |
| D9 | `evals` | harness de evaluación: datasets, corridas A/B (con contexto vs "a lo bruto"), métricas de tokens, costo y exactitud, reportes | 2 000 |

### E. Integraciones (puerto + adapter)
| # | Paquete | Qué contiene | Mín. LoC |
|---|---|---|---|
| E1 | `actors` + `adapter-actors-apify` | correr Actors, esperar, leer datasets, costo por corrida | 1 800 |
| E2 | `files` + `adapter-files-box` | carpetas, archivos, subida, metadatos, búsqueda | 1 800 |
| E3 | `messaging` + adapters Slack, email (AgentMail/Resend), GitHub issues | 2 500 |
| E4 | `sources` | lectores para alimentar `context`: repos GitHub, historial de Slack, docs | 2 000 |
| E5 | `payments-x402` | cliente y servidor del protocolo HTTP 402 (desafío, pago, reintento), interfaz de wallet | 1 500 |
| E6 | `web` | fetch seguro, extracción de texto/HTML, adapter Firecrawl | 1 200 |

### F. Delivery
| # | Paquete | Qué contiene | Mín. LoC |
|---|---|---|---|
| F1 | `http` | router, middleware, auth por token, SSE, rate limit | 2 000 |
| F2 | `mcp` | servidor MCP (stdio + HTTP) que expone servicios | 1 500 |
| F3 | `cli` | CLI de máquinas, vcs, agente, jobs, evals | 1 500 |
| F4 | `dashboard` | UI web mínima sin framework pesado (estado, corridas, costos, citas) | 1 500 |
| F5 | `app` | composition root del monolito: arma todo según config y corre como service de Sprite en `:8080` | 800 |

**Total mínimo: ~84 000 LoC.** Supera de sobra el piso de 30 000, así que el piso se cumple aunque solo se haga una parte.

## Cobertura de las ideas para los jueces
- Pinecone (Asaf): `context` + `vector` (Pinecone) + `sql` + `sources` + `evals` (respuesta con citas vs "a lo bruto", con tokens medidos por `telemetry`).
- Ollama (Michael) y Fly (Scott): `adapter-llm-ollama` + `llm` router + `timetravel` + `jobs` (keep-awake con la Tasks API).
- Apify (Robert): `adapter-actors-apify` + `evals` + `CostLedger`; `payments-x402` aparte, porque el connector no usa x402.
- Box (Carter): `adapter-files-box` + `adapter-blob-box`.

## Orden de construcción (oleadas, 4 agentes a la vez)
0. **En curso:** A1 core + contratos, B2 sprites-api, B4 fly-api, C1 docvcs-engine.
1. A2 telemetry, A4 testkit, D1 connectors, D2 llm.
2. B1 machine, B3/B5/B6 adapters de máquina, C3–C5 blob y kv.
3. D3 adapters LLM, D4 embeddings, C7 vector, C6 sql.
4. D5 context, D6 tools, D8 policy, E4 sources.
5. D7 agent, D9 evals, B7 timetravel, B8 jobs.
6. E1 Apify, E2 Box, E3 messaging, E5 x402, E6 web, C2 vcs.
7. F1–F5 delivery y composition root (A3).

Cada tarea lleva como criterio de aceptación `typecheck`, `test` y `loc --min`, con `maxRepairs` alto para que Silka la devuelva hasta cumplirlos.
