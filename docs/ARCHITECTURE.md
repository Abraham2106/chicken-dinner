# chicken-dinner — arquitectura

> **Fuente de verdad del inventario de módulos: [`INFRA-CATALOG.md`](INFRA-CATALOG.md)** (arquitectura hexagonal, ~40 paquetes, orden de oleadas). La tabla de abajo es la primera versión y queda como referencia.

Biblioteca TypeScript, reutilizable en cualquier proyecto, para trabajar con **máquinas Linux en la nube efímeras o persistentes** (Fly.io Sprites, Fly Machines, local) y un **"git para documentos"** que versiona archivos dentro de esas máquinas. Encima, un agente personal que vive en un Sprite y usa connectors (entrada de Fly.io Hacksgiving 2026; ver `CONTEXTO-HACKSGIVING.md`).

## Meta no negociable
- **≥ 30 000 líneas de código TypeScript** (src + tests, sin contar comentarios vacíos, `node_modules`, `dist`, lockfiles ni JSON/MD). Se mide con `npm run loc` (script `scripts/loc.mjs`, lo crea la fase 0).
- Código real y funcional: nada de relleno, código duplicado, generado sin sentido ni mocks en lugar de implementaciones. Cada módulo tiene tests que pasan.

## Convenciones
- Monorepo con **npm workspaces**, paquetes en `packages/*`, nombre `@chicken-dinner/<paquete>`.
- TypeScript estricto (`strict`, `noUncheckedIndexedAccess`), ESM, Node ≥ 20, sin dependencias de runtime salvo que sean imprescindibles (preferir `node:` built-ins y `fetch`).
- Tests con **vitest**; build con `tsc -b` (project references).
- Scripts raíz obligatorios: `npm run build`, `npm test`, `npm run typecheck`, `npm run lint` (eslint), `npm run loc`.
- Errores tipados (`CdError` con `code`), `Result<T,E>` opcional, nada de `any` sin justificar.
- Cada paquete expone su API pública desde `src/index.ts` y tiene `README.md` propio.
- Patrón ports & adapters: `core` y los dominios definen interfaces (puertos); los `adapter-*` las implementan. Ningún paquete de dominio importa un adapter.

## Paquetes (presupuesto aproximado de LoC incl. tests)
| Paquete | Rol | LoC |
|---|---|---|
| `core` | Errores, Result, ids, clock, logger, event bus tipado, retry/backoff, cancelación (AbortSignal), config loader, plugin registry, scheduler/cron, utilidades de streams | 3 000 |
| `sprites-api` | Cliente de bajo nivel de `api.sprites.dev` (REST + WebSocket), autónomo | 3 500 |
| `fly-api` | Cliente de bajo nivel de la Machines API, autónomo | 3 000 |
| `docvcs-engine` | Motor puro del vcs: objetos, stores, refs, Myers diff, diff3 merge, packs, fsck | 4 500 |
| `machine` | Puerto `MachineProvider` / `Machine`: crear, iniciar, dormir, destruir, `exec` (stream y buffer), archivos (push/pull/ls/stat), services, checkpoints, URLs, políticas de red. **Pool efímero** (leases con TTL, reaper, límites), etiquetas, selección de provider | 3 500 |
| `adapter-sprites` | Cliente REST + WebSocket de `api.sprites.dev` implementando `machine`: exec, files, services, checkpoints/restore, url auth, network policy, gateway de connectors | 3 500 |
| `adapter-fly-machines` | Cliente de la Machines API (`api.machines.dev/v1`): apps, machines, volumes, secrets, wait states, implementando `machine` | 2 500 |
| `adapter-local` | Provider local (procesos + directorios sandbox, checkpoints por snapshot de directorio) y provider en memoria para tests | 2 500 |
| `vcs` | "Git para documentos": object store direccionado por contenido (blob/tree/commit, SHA-256), refs/branches/tags, index/staging, log, diff de líneas (Myers), merge a 3 vías con conflictos, checkout/commit desde/hacia una `Machine`, mapeo opcional a checkpoints, sync/push/pull entre stores (packs), backends de almacenamiento: memoria, filesystem, S3-compatible | 5 500 |
| `connectors` | Cliente del gateway de Sprites (`/v1/gateway/...`, `list`), adapters tipados: LLM (Anthropic, OpenAI, OpenRouter), GitHub, Slack, Box, Pinecone, Custom API; puerto `LlmClient` | 3 000 |
| `agent` | Runtime de agente: tools tipadas, loop con LLM, políticas y presupuesto, memoria persistente, tools que operan máquinas y el vcs | 3 000 |
| `server` | API HTTP (node:http) + dashboard web mínimo, corre como service de Sprite en `:8080` | 2 000 |
| `mcp` | Servidor MCP (stdio + HTTP) que expone máquinas, vcs y agente como tools | 1 500 |
| `cli` | CLI `cd` / `chicken`: machines, vcs (init/commit/log/diff/branch/merge/push), agent | 1 500 |
| `examples/*` | Ejemplos ejecutables | 500+ |

Total objetivo ≈ 32 000.

## Oleadas
- **Oleada 0 (4 agentes en paralelo):** (a) scaffold del monorepo, tooling, `scripts/loc.mjs`, `core` completo y contratos de `machine`, `vcs`, `connectors`; (b) `sprites-api`; (c) `fly-api`; (d) `docvcs-engine`. Los paquetes b–d son autónomos y se integran a los workspaces al fusionar.
- **Oleada 1 (paralelo):** `machine` (impl. pool), `adapter-sprites` (sobre `sprites-api`), `adapter-fly-machines` (sobre `fly-api`), `adapter-local`, `vcs` (sobre `docvcs-engine` + máquinas), `connectors`.
- **Oleada 2 (paralelo):** `agent`, `server`, `mcp`, `cli`.
- **Oleada 3:** integración, ejemplos, despliegue en Sprite con connector, README raíz con evidencia, verificación de LoC ≥ 30 000.

## Acciones humanas (no delegables)
`fly auth login`, `sprite login`, crear connectors en el dashboard, publicar demo y enviar formulario de Hacksgiving.
