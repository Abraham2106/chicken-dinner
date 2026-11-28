# Auditoría fase 1 — servicios externos

Alcance: `sprites-gateway`, `box`, `jev`, `pinecone`, `ollama-cloud`, `apify`, `link-payments`, `http402`, `connectors-misc`, `sprite-runtime`, `checkpoints` y `sprite-rebuild`, en `1244a3e`. Inspección estática y ejecución local; ninguna llamada a servicios externos. Los tests HTTP observados usan transportes inyectados o servidores en `127.0.0.1` (por ejemplo `packages/apify/test/fakes/apify-server.ts:287-291`, `packages/ollama-cloud/test/fakes/ollama-server.ts:101-105`, `packages/connectors-misc/test/fakes/http-server.ts:50-63`). El test de socket usa una ruta temporal o named pipe (`packages/sprite-runtime/test/socket.test.ts:55-75`). No se validó ninguna API real ni la configuración de conectores de una cuenta Fly.

## Línea base

Todos los comandos de la tabla se ejecutaron **desde la raíz**, usando literalmente los valores `scripts.typecheck` y `scripts.test` de cada `package.json`. El resultado de typecheck sin salida significa que `tsc` terminó con exit 0. Los conteos son de la segunda corrida de los mismos scripts de test; la primera también terminó con exit 0.

| Paquete | Comando | Exit | Resultado |
|---|---|---:|---|
| sprites-gateway | `node toolchain/node_modules/typescript/bin/tsc -p packages/sprites-gateway/tsconfig.json` | 0 | typecheck limpio |
| sprites-gateway | `node --test "packages/sprites-gateway/test/**/*.test.ts"` | 0 | tests 56, pass 56, fail 0, skipped 0 |
| box | `node toolchain/node_modules/typescript/bin/tsc -p packages/box/tsconfig.json` | 0 | typecheck limpio |
| box | `node --test "packages/box/test/**/*.test.ts"` | 0 | tests 44, pass 44, fail 0, skipped 0 |
| jev | `node toolchain/node_modules/typescript/bin/tsc -p packages/jev/tsconfig.json` | 0 | typecheck limpio |
| jev | `node --test "packages/jev/test/**/*.test.ts"` | 0 | tests 77, pass 77, fail 0, skipped 0 |
| pinecone | `node toolchain/node_modules/typescript/bin/tsc -p packages/pinecone/tsconfig.json` | 0 | typecheck limpio |
| pinecone | `node --test "packages/pinecone/test/**/*.test.ts"` | 0 | tests 43, pass 43, fail 0, skipped 0 |
| ollama-cloud | `node toolchain/node_modules/typescript/bin/tsc -p packages/ollama-cloud/tsconfig.json` | 0 | typecheck limpio |
| ollama-cloud | `node --test "packages/ollama-cloud/test/**/*.test.ts"` | 0 | tests 45, pass 45, fail 0, skipped 0 |
| apify | `node toolchain/node_modules/typescript/bin/tsc -p packages/apify/tsconfig.json` | 0 | typecheck limpio |
| apify | `node --test "packages/apify/test/**/*.test.ts"` | 0 | tests 70, pass 70, fail 0, skipped 0 |
| link-payments | `node toolchain/node_modules/typescript/bin/tsc -p packages/link-payments/tsconfig.json` | 0 | typecheck limpio |
| link-payments | `node --test "packages/link-payments/test/**/*.test.ts"` | 0 | tests 60, pass 60, fail 0, skipped 0 |
| http402 | `node toolchain/node_modules/typescript/bin/tsc -p packages/http402/tsconfig.json` | 0 | typecheck limpio |
| http402 | `node --test "packages/http402/test/**/*.test.ts"` | 0 | tests 59, pass 59, fail 0, skipped 0 |
| connectors-misc | `node toolchain/node_modules/typescript/bin/tsc -p packages/connectors-misc/tsconfig.json` | 0 | typecheck limpio |
| connectors-misc | `node --test "packages/connectors-misc/test/**/*.test.ts"` | 0 | tests 48, pass 48, fail 0, skipped 0 |
| sprite-runtime | `node toolchain/node_modules/typescript/bin/tsc -p packages/sprite-runtime/tsconfig.json` | 0 | typecheck limpio |
| sprite-runtime | `node --test "packages/sprite-runtime/test/**/*.test.ts"` | 0 | tests 48, pass 48, fail 0, skipped 0 |
| checkpoints | `node toolchain/node_modules/typescript/bin/tsc -p packages/checkpoints/tsconfig.json` | 0 | typecheck limpio |
| checkpoints | `node --test "packages/checkpoints/test/**/*.test.ts"` | 0 | tests 35, pass 35, fail 0, skipped 0 |
| sprite-rebuild | `node toolchain/node_modules/typescript/bin/tsc -p packages/sprite-rebuild/tsconfig.json` | 0 | typecheck limpio |
| sprite-rebuild | `node --test "packages/sprite-rebuild/test/**/*.test.ts"` | 0 | tests 57, pass 57, fail 0, skipped 0 |

Total: **642 pass, 0 fail, 0 skipped**. `npm run loc` no pudo arrancar en PowerShell por la política de ejecución de `npm.ps1` (exit 1, `PSSecurityException`); `npm.cmd run loc` sí arrancó, pero terminó con exit 1 y `Missing script: "loc"` (el `package.json` raíz solo define `typecheck`, `test`, `typecheck:all` y `test:all`). Esta auditoría no añadió líneas a `src` ni `test`.

## Hallazgos

| ID provisional | Severidad | Descripción | Evidencia | Requisito relacionado |
|---|---|---|---|---|
| A-01 | alta | El puerto Box no permite añadir una línea a un diario existente ni leer una edición humana como corrección. Solo sube archivos nuevos; además bloquea explícitamente la subida de una nueva versión y `DELETE`. Para cumplir el diario único y legible de Standing hace falta una estrategia de escritura/lectura adicional y decidir cómo preservar la historia. | `packages/box/src/types.ts:163-174` (única escritura `uploadNewFile`); `packages/box/src/guard.ts:31-44` (bloquea sobrescritura y borrado); `docs/standing/SRS.md:106,336-348` (diario y corrección). | FR-10 Must, FR-11 Could, NFR-05, NFR-06, ADR-009 |
| B-01 | media | Los clientes de socios tienen modos de token directo hacia hosts externos. El transporte central exige loopback salvo `allowNonLoopback`, pero varios clientes de proveedor aceptan token y URL real sin comprobar que corren fuera de un Sprite. La composición de Standing debe forzar `gateway` para satisfacer la prohibición de llaves en Sprites; la suite local no prueba ese despliegue. No se observó un token real hardcodeado. | `packages/sprites-gateway/src/transport.ts:110-135`; `packages/box/src/transport.ts:36-66`; `packages/pinecone/src/request.ts:25-32,108-119`; `packages/apify/src/transport.ts:55-82`; `docs/standing/SRS.md:189,445`. | C-15, NFR-01 |
| B-02 | media | `http402` implementa y exporta el esquema x402 y un pagador que puede emitir su prueba de pago. Standing decide explícitamente usar Link y excluir x402/cripto. El paquete puede permanecer en la biblioteca, pero debe quedar fuera del recorrido de pagos de Standing. Su mera presencia no prueba que el producto lo use. | `packages/http402/src/types.ts:4-24`; `packages/http402/src/index.ts:27-28,43-45`; `packages/http402/src/client.ts:122-135,188-195`; `docs/standing/ADRs.md:141-159`; `docs/standing/SRS.md:82,159`. | ADR-006, U-04, FR-06, NFR-14 |
| B-03 | media | El diff de checkpoints exige que el mismo archivo exista tanto en el snapshot como en el estado actual. Si la consolidación poda eliminando un archivo, `readText` del lado actual lanza `not_found` y no se produce el diff que debe mostrar la conexión podada. Si la poda edita un archivo que permanece, esta limitación no aplica. | `packages/checkpoints/src/core.ts:106-120` (`Promise.all` de ambas lecturas); `packages/checkpoints/src/file-store.ts:19-26` (`ENOENT` → `not_found`); `docs/standing/SRS.md:361-368` (diff tras poda). | FR-13, FR-12 |
| B-04 | media | El propio paquete Box declara sin verificar los sufijos del gateway para distinguir `api.box.com` de `upload.box.com`. Sus tests prueban el fake, no confirman que la subida real del Trust Journal llegue por el conector. Es un riesgo de integración para un requisito Must, no un fallo observado de la API. | `packages/box/README.md:131,144,158`; `packages/box/src/transport.ts:12,53-66`; `packages/box/src/testing.ts:376-403`. | C-15, FR-10, NFR-01 |
| C-01 | baja | El ledger local por defecto de Link se guarda en un array en memoria. Tras un despertar en frío se pierde ese registro preventivo y puede repetirse el cómputo local; el propio código indica que el servidor Link conserva la autoridad sobre sus límites. Standing necesita persistir por separado su tope por relación. | `packages/link-payments/src/client.ts:47-53`; `packages/link-payments/src/limits.ts:1-3,15-34`; `packages/link-payments/src/types.ts:92-99`; `docs/standing/SRS.md:287-297`. | FR-05, NFR-04 |

**Búsqueda de problemas enterrados.** El comando `rg -n 'not implemented|not_implemented|TODO|FIXME|\.only\(|\.todo\(|\.skip\(' packages/sprites-gateway packages/box packages/jev packages/pinecone packages/ollama-cloud packages/apify packages/link-payments packages/http402 packages/connectors-misc packages/sprite-runtime packages/checkpoints packages/sprite-rebuild` solo devolvió `packages/sprite-runtime/test/socket.test.ts:75: t.skip('AF_UNIX no disponible en esta plataforma')`; la corrida local reportó `skipped 0`. Una búsqueda por archivos de test con `it`/`test` y sin `assert.`/`expect(` señaló `pinecone/test/contract.test.ts`, `ollama-cloud/test/contract.test.ts` y `sprite-runtime/test/contract.test.ts`; son lanzadores de suites de contrato con aserciones en `test/contract.ts`, no tests vacíos. No se identificaron `only`, stubs `not implemented`, aserciones triviales ni fetch a servicios externos durante la ejecución. Esta revisión estática no demuestra ausencia absoluta de otros defectos.

## Qué sirve para Standing

| Paquete | Juicio | Razón ligada al SRS |
|---|---|---|
| sprites-gateway | sirve tal cual | Puerto HTTP y transporte simulado sin red; base para C-15/NFR-01, con gateway sin `Authorization` (`src/transport.ts:89-106,273-275`). |
| box | sirve con cambios | Descarga y subida nueva sirven, pero falta resolver el diario y sus correcciones de FR-10/FR-11 (A-01) y verificar la ruta real (B-04). |
| jev | sirve con cambios | Puerto `JevClient` y fake sirven para FR-09; el juicio concreto y la reproducción grabada de NFR-02 pertenecen a la integración (`src/types.ts:125-130`, `src/testing.ts:197`). |
| pinecone | sirve con cambios | Puerto/fake de índice sirven para FR-08; hay que aplicar el umbral y la caída del lazo en Standing (`src/client.ts:62-73`, `src/testing.ts:165`). |
| ollama-cloud | sirve tal cual | Cliente de chat/generate y fake local permiten FR-16 por gateway (`src/transport.ts:32-49`, `test/fakes/ollama-server.ts:84-105`). |
| apify | sirve con cambios | Cliente/fake de Actor sirven para FR-15; el anfitrión debe tratar sus resultados como datos no confiables según NFR-13 (`src/types.ts:243-255`, `src/testing.ts:113`). |
| link-payments | sirve con cambios | Solicitud de gasto por gateway y aprobación humana obligatoria apoyan FR-06; el ledger local no persiste (C-01) y FR-07 exige registro simulado etiquetado (`src/gateway-executor.ts:71-91`, `src/client.ts:47-53`). |
| http402 | sobra | El flujo x402/MPP contradice ADR-006/U-04 para los pagos del demo (B-02). |
| connectors-misc | sobra | Exa, Tavily, Firecrawl, correo, Slack y GitHub no están en el recorrido Must de FR-01..FR-21 (`README.md:7-13`; `docs/standing/SRS.md:214-221`). |
| sprite-runtime | sirve con cambios | Services, Tasks y despertar ayudan FR-12/NFR-03; el `Heartbeat` con intervalo debe usarse solo durante trabajos activos (`src/tasks.ts:178-197,237-247`). |
| checkpoints | sirve con cambios | Crear y comparar snapshots sirve FR-12/FR-13; diff de archivo eliminado requiere tratamiento (B-03). |
| sprite-rebuild | sobra | Reconstrucción y sondeos no forman parte del demo Must; sus puertos/fakes son útiles para mantenimiento posterior (`src/types.ts:21-41`, `src/testing.ts:21-71`). |

Los doce paquetes exponen un puerto o transporte inyectable y un doble utilizable sin red (por ejemplo los `src/testing.ts` de cada paquete o, en Ollama, `test/fakes/ollama-server.ts`). Los clientes de proveedores ofrecen ruta de gateway, pero la selección de modo en la aplicación aún debe verificarse para C-15/NFR-01. No se encontraron credenciales reales ni URLs de cuentas reales hardcodeadas fuera de constantes de endpoints y ejemplos de prueba en estos paquetes; la búsqueda fue estática.
