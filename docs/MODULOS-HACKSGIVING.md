# Catálogo de módulos para Hacksgiving (sin producto elegido)

Objetivo: construir **todos** los módulos que sugiere `investigacion-profunda.md` (27 nov 2026), aunque no se usen, para que cualquier idea que se elija después ya tenga sus piezas. Mano de obra: OpenCode con `opencode/hy4-flash-free` (gratis). Cada módulo es un paquete autónomo `@chicken-dinner/<nombre>` en `packages/`, sin dependencias de runtime, con tests contra servidores falsos y la documentación oficial citada.

## A. Conectores (cada uno habla por el gateway de Sprites; modo directo solo local)
| Paquete | Qué cubre | Para quién (investigación) |
|---|---|---|
| `sprites-gateway` | Transporte `api.sprites.dev/v1/gateway/...` sin Authorization, `/v1/gateway/list`, `setup_url`, registro de uso por llamada | Scott: "You do not. You do not." |
| `ollama-cloud` | Chat y streaming NDJSON, `/api/tags`, uso con `prompt_eval_cached_count`, tiempo al primer token, prefijo estable para caché KV, router de un modelo por tarea | Michael; Diogo (KV cache) |
| `jev` | System One: Noul, Choice, Score; validación estricta (NaN/∞ = "no sé"); proveedores TypeSafe, OpenRouter, Ollama Cloud, Gemini Decisions | Daniel; Robert |
| `pinecone` | Índice idempotente, namespaces, embeddings integrados, búsqueda híbrida, rerank, metadatos de procedencia | Asaf |
| `apify` | Correr Actors, datasets, `run_id`, costo por corrida, búsqueda en la Store con señal de uso | Robert |
| `box` | Carpetas, archivos, sha1, versiones, metadatos, subida de archivos nuevos y fechados, guardia anti-sobrescritura | Carter |
| `link-payments` | Tarjeta de un solo uso con contexto ≥ 100 caracteres, aprobación humana, vencimiento | Scott (The Tab) |
| `http402` | Desafíos HTTP 402 (x402 y MPP): leer el desafío, pedir aprobación, reintentar con prueba de pago | Robert (x402); Fly (MPP) |
| `connectors-misc` | Clientes finos para Exa, Tavily, Firecrawl, AgentMail, Resend, Slack (chat.postMessage), GitHub issues | Señales del tablero |

## B. Sprite como computadora
| Paquete | Qué cubre | Para quién |
|---|---|---|
| `sprite-runtime` | Services, Tasks API con heartbeat, conciencia de sueño y despertar ("¿qué cambió mientras dormía?"), reloj que no viaja | Scott; Cryo |
| `checkpoints` | Checkpoint con comentario antes de lo riesgoso, diff contra `/.sprite/checkpoints/vN` sin restaurar, restore, bitácora | Scott (andon, undo) |
| `brain-hands` | Sprite casa durable + Sprite desechable que ejecuta lo que escribe el modelo y se tira | Fly: "happy to set on fire" |
| `route-policy` | Políticas de rutas por conector como código, aplicarlas por API, y pruebas negativas (403 esperados) | Fly connectors; Carter |
| `sprite-rebuild` | Reconstruir un Sprite desde git + Box + Pinecone; prueba de vida de conectores | Riesgos del foro de Fly |

## C. Patrones del panel
| Paquete | Qué cubre | Para quién |
|---|---|---|
| `decisions` | Screen Noul, fan-out especulativo, Noul compañera, umbrales por riesgo, puntaje compuesto, tablas de verdad, modo sombra, circuit breaker fail-open, cascada verificada | Daniel; Robert; Sasha Sheng |
| `provenance` | Tarjeta de procedencia (archivo+sha1, run_id, modelo, Sprite, permiso) y las cinco partes del contexto (semántica, autoridad, política, frescura, procedencia) | Asaf; Schad; Michael; Carter; Scott |
| `curated-memory` | Log que fluye vs memoria curada que se promueve a propósito; lecciones con esquema; linaje por sha1; deprecar sin borrar; puerta de entrada y de salida | Fly (context engineering); Carter; Edo Liberty |
| `evals` | Primero determinista, juez con rúbrica fija, el código anula al juez, test sellado con intervalo de Wilson, etiquetas de falla, controles negativos, "todo skipped = fallo" | Robert; TypeSafe; ris; Clean Room |
| `context-meter` | Tokens, % de ventana (regla del 40 %), caché medida, costo por corrida calculado desde afuera | Robert; Michael; Asaf |
| `scorer` | Agente calificador con criterios en markdown; si un criterio falla 3 veces en 2 semanas, propone un cambio de prompt que aprueba un humano | Fly software factory |
| `handoff` | Brief chico y estructurado para pasar la posta entre agentes (quién soy, bitácora, relevo) | Relevo; Ash Ashutosh |
| `temporal-facts` | Hechos con fecha y fuente, diff semanal, "qué creía hace un mes" | ¿Qué cambió?; Asaf |
| `proof-site` | Generar `/judge` (60 s, 3 min, 10 min), `/proof` con fallos y `ESTADO.md` desde un `FACTS.json` | Salvor; Mailkeep; ASHES |
| `learning-loop` | Pregunta antes de mostrar (evocación), andamiaje que se retira, brecha creer/recordar | Bjork; Roediger y Karpicke; Carter |

## Reglas para cada módulo
- Leer la documentación oficial en la web y citarla en la cabecera de cada cliente.
- Sin llaves en código ni logs. Un error de una API nunca es "no" ni lista vacía.
- Puerta de calidad (Silka): `tsc` del toolchain compartido, `node --test`, mínimo de LoC de src.
- El manager (Claude) no escribe código: revisa, verifica e integra.
