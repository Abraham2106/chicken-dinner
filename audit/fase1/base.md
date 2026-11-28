# Auditoría fase 1 — base y tooling

Corte: 8e38642, rama silka/tk-9865668d. Alcance: core, kv, blob, policy, route-policy, context-meter, temporal-facts; scripts y tsconfig de raíz y de packages/*. Se ejecutó Node v24.22.3. Sin llamadas a servicios externos ni uso de credenciales.

## Línea base

Cada comando de paquete es el valor de scripts.typecheck o scripts.test de su package.json, ejecutado desde la raíz. El exit indicado es el del proceso Node, no el del bucle de PowerShell que recogió la salida. Los tests usan el reporter por defecto de Node; los conteos son sus líneas finales «ℹ tests/pass/fail/skipped/todo».

| Paquete | Comando | Exit | Resultado |
|---|---|---:|---|
| core | node toolchain/node_modules/typescript/bin/tsc -p packages/core/tsconfig.json | 0 | Sin diagnósticos |
| core | node --test "packages/core/test/**/*.test.ts" | 0 | tests 59, pass 59, fail 0, skipped 0, todo 0 |
| kv | node toolchain/node_modules/typescript/bin/tsc -p packages/kv/tsconfig.json | 0 | Sin diagnósticos |
| kv | node --test "packages/kv/test/**/*.test.ts" | 0 | tests 182, pass 182, fail 0, skipped 0, todo 0 |
| blob | node toolchain/node_modules/typescript/bin/tsc -p packages/blob/tsconfig.json | 0 | Sin diagnósticos |
| blob | node --test "packages/blob/test/**/*.test.ts" | 0 | tests 221, pass 221, fail 0, skipped 0, todo 0 |
| policy | node toolchain/node_modules/typescript/bin/tsc -p packages/policy/tsconfig.json | 0 | Sin diagnósticos |
| policy | node --test "packages/policy/test/**/*.test.ts" | 0 | tests 251, pass 251, fail 0, skipped 0, todo 0 |
| route-policy | node toolchain/node_modules/typescript/bin/tsc -p packages/route-policy/tsconfig.json | 0 | Sin diagnósticos |
| route-policy | node --test "packages/route-policy/test/**/*.test.ts" | 0 | tests 41, pass 41, fail 0, skipped 0, todo 0 |
| context-meter | node toolchain/node_modules/typescript/bin/tsc -p packages/context-meter/tsconfig.json | 0 | Sin diagnósticos |
| context-meter | node --test "packages/context-meter/test/**/*.test.ts" | 0 | tests 60, pass 60, fail 0, skipped 0, todo 0 |
| temporal-facts | node toolchain/node_modules/typescript/bin/tsc -p packages/temporal-facts/tsconfig.json | 0 | Sin diagnósticos |
| temporal-facts | node --test "packages/temporal-facts/test/**/*.test.ts" | 0 | tests 73, pass 73, fail 0, skipped 0, todo 0 |
| raíz, selección del área | npm.cmd run typecheck -- core kv blob policy route-policy context-meter temporal-facts | 0 | Los siete «ok», sin diagnósticos |
| raíz, selección del área | npm.cmd test -- core kv blob policy route-policy context-meter temporal-facts | 0 | Los siete «ok»; 887 tests, 887 pass, 0 fail, 0 skipped, 0 todo |
| raíz | npm.cmd run loc | 1 | «npm error Missing script: "loc"» |

La raíz sí tiene package.json: sus scripts typecheck/test llaman a scripts/run-all.mjs y, sin argumentos, recorren los 28 directorios de packages (package.json:1; scripts/run-all.mjs:13-30). El comando con nombres limita la ejecución al área, como se comprobó arriba. **No ejecuté el barrido completo de 28 paquetes**; la conclusión de exit 0 se limita a estos siete. Los 28 tsconfig.json de paquete extienden ../../tsconfig.base.json e incluyen src y test (comando de inventario: Get-ChildItem packages -Directory, ConvertFrom-Json de cada tsconfig). El base concentra strict, noUncheckedIndexedAccess, NodeNext, erasableSyntaxOnly y typeRoots relativo (tsconfig.base.json:1).

Para un clon limpio **con Node ≥ 24 ya disponible**, los comandos actuales del área no requieren red: git ls-files toolchain mostró 240 archivos versionados; node toolchain/node_modules/typescript/bin/tsc --version devolvió «Version 5.9.3»; los scripts de package.json y typeRoots son relativos. Esto es una inferencia de archivos versionados y ejecuciones en este worktree, no una prueba de un clon aislado. La búsqueda estática de skip/todo/only, aserciones triviales y «not implemented» no encontró casos en los siete paquetes; dos archivos contract.test.ts sin assert directo instancian suites de contrato con aserciones. Los fetch observados en tests del área apuntan a servidores falsos locales o usan transporte inyectado (por ejemplo, packages/blob/test/adapter-s3.test.ts:19-31 y packages/route-policy/test/http.test.ts:52).

## Hallazgos

Severidad alta significa bloqueo comprobado de construcción/prueba o de un requisito Must del SRS. Las incertidumbres de integración se clasifican como media, sin afirmar que el servicio real falle.

| ID provisional | Severidad | Descripción | Evidencia | Requisito relacionado |
|---|---|---|---|---|
| A-01 | media | Falta el conteo LoC y también los scripts build/lint que la arquitectura aún declara obligatorios. El control de LoC exigido por AGENTS.md no se puede ejecutar. | npm.cmd run loc → exit 1, «Missing script: "loc"»; package.json:1 solo declara typecheck, test y alias :all; AGENTS.md:22 y docs/ARCHITECTURE.md:15 piden loc/build/lint. | — |
| A-02 | media | La guía para agentes y seis README del área siguen mandando a un tsc en C:/Users/solan/... fuera del repo. Un clon limpio que siga esas instrucciones fallará aunque el script relativo actual y el toolchain vendorizado sí funcionan. | AGENTS.md:14-16; packages/core/README.md:198, packages/blob/README.md:123, packages/policy/README.md:214, packages/route-policy/README.md:88, packages/context-meter/README.md:84 y packages/temporal-facts/README.md:87; frente a package.json:1, tsconfig.base.json:1 y toolchain/README.md:1-8. | NFR-02 |
| A-03 | media | La ruta de subida de Box por el gateway de Sprites sigue siendo una suposición; los tests sustituyen explícitamente las URL por las de un servidor falso. El contrato que pasa no prueba que el diario real pueda escribirse por el conector. | packages/blob/README.md:134 dice «suposición sin verificar en vivo»; packages/blob/test/adapter-box.test.ts:9-15 inyecta apiBase y uploadBase del fake y :25-30 ejecuta el contrato gateway contra ese fake; packages/blob/src/adapter-box.ts:108-114 construye la ruta real. | FR-10, NFR-01 |
| A-04 | media | El governor construye la guardia de red sin resolver DNS salvo que el llamador inyecte un resolver. En ese modo una URL con hostname puede recibir allowed sin dirección validada; si después se hace un fetch normal, la decisión no garantiza que la IP de destino sea pública. | packages/policy/src/governor.ts:62-66; packages/policy/src/network.ts:320 devuelve allowed con addresses vacío; packages/policy/test/network.test.ts:310-313 confirma ese comportamiento. Es un riesgo de integración, no una llamada de red observada. | ADR-003 |
| A-05 | media | KV usa sondeo por defecto para watch cada 100 ms y para el listener de cola al quedar sin trabajo. Un consumidor que los deje activos durante el reposo necesitará detenerlos o cambiar el mecanismo antes de cumplir la prueba de sueño del Sprite. | packages/kv/src/store.ts:41, :166-192; packages/kv/src/queue.ts:62-66, :127-133; NFR-03 en docs/standing/SRS.md:447 exige «sin ... sondeos que los mantengan despiertos sin necesidad». No se probó sueño real. | NFR-03 |
| A-06 | media | El barrido automático de expirados en SQLite descarta cualquier rechazo de sweep sin avisar al llamador; las pruebas de ese adapter fijan sweepIntervalMs: 0, así que prueban el barrido manual pero no la ruta periódica por defecto. Una falla de mantenimiento podría quedar invisible. | packages/kv/src/adapters/sqlite.ts:107-113 contiene this.sweep().catch(() => undefined); packages/kv/test/sqlite.test.ts:26, :36, :47, :66, :71, :86, :92, :100, :114 desactivan el timer; :106-107 solo prueba sweep manual. | FR-02 |
| A-07 | baja | context-meter guarda registros, alertas y estado de alerta en memoria. Si se usa para observabilidad continua después de un cold wake, pierde ese historial; la persistencia SQLite está pendiente. No sustituye la revisión de uso de Fly que pide el SRS. | packages/context-meter/src/meter.ts:108-110; packages/context-meter/README.md:100; docs/standing/SRS.md:448 define la comprobación de costo de Fly. | NFR-04 |
| A-08 | baja | La arquitectura histórica sigue describiendo otro producto y un toolchain distinto: «git para documentos», Node ≥ 20, vitest y tsc -b. Puede dirigir la integración de Standing hacia pruebas y paquetes equivocados. | docs/ARCHITECTURE.md:5, :13-15, :20-42 frente a docs/standing/SRS.md:20-34, AGENTS.md:10-16 y package.json:1. | NFR-02 |

## Qué sirve para Standing

| Paquete | Veredicto | Razón ligada a requisitos |
|---|---|---|
| core | sirve tal cual | Result, reloj, retry, cancelación y concurrencia son utilidades para reproducir eventos y tolerar esperas (NFR-02, NFR-10); los contratos de Scheduler/ConfigLoader siguen solo como interfaces (packages/core/README.md:170-185), por lo que FR-12 necesita su propia integración. |
| kv | sirve con cambios | Memoria y node:sqlite con atómicas y contrato de 182 tests son base útil para guardar eventos/lazos (FR-02); desactivar el sondeo en reposo y observar errores del barrido para NFR-03 (A-05/A-06). |
| blob | sirve con cambios | El adapter Box por gateway es una base para el Trust Journal sin token local (FR-10, NFR-01), pero hay que validar la ruta real de subida y definir la escritura de líneas legibles con causa (A-03; NFR-05/06). |
| policy | sirve con cambios | El governor ya ofrece aprobación y presupuesto para acciones payment.spend (packages/policy/src/types.ts:11, :24-37; packages/policy/src/governor.ts:105-127); Standing debe ligar sus decisiones al W y al techo por contraparte (FR-04/05/06) y configurar resolución de red (A-04). |
| route-policy | sirve con cambios | Su default deny y middleware 403 sirven para controles negativos de permisos (packages/route-policy/src/engine.ts:212-216; packages/route-policy/README.md:3), pero la tabla de niveles dependiente de W y la invitación ligada al dueño no están en este puerto de conector (FR-01/04). |
| context-meter | sobra para el camino mínimo | Mide tokens/caché/costo de modelos, no el uso de Fly que verifica NFR-04 (packages/context-meter/README.md:43-59; SRS.md:448); útil después para observabilidad si se añade persistencia. |
| temporal-facts | sirve con cambios | Su historial con procedencia y archivo atómico ayuda a explicar cambios y recuperar estado (NFR-06, FR-02; packages/temporal-facts/README.md:14, :77-81), pero no representa por sí solo el lazo dirigido W ni la reproducción de la regla FR-03. |

Pendiente de comprobar fuera de esta auditoría sin red: gateway Box real, sueño del Sprite con listeners activos y clon aislado. No se cambiaron paquetes ni scripts. LoC añadidas de src: 0; de test: 0. npm.cmd run loc no está disponible en la raíz.
