# Auditoría fase 1 — producto y evidencia

Revisión local de `silka/tk-5bccd934` sobre `b2f1a19` (28-11-2026). Se leyeron `docs/ARCHITECTURE.md`, `docs/CONTEXTO-HACKSGIVING.md`, `docs/standing/SRS.md`, `docs/standing/ADRs.md` y `docs/standing/standing-contexto.md`. Se ejecutaron solo comandos locales; las suites usan dobles, transportes inyectados y servidores de loopback. No se hicieron llamadas a proveedores. Un test local que pasa **no** acredita la integración en un Sprite ni una prueba T-01/T-02/T-13 en vivo.

## Línea base

Comandos ejecutados desde la raíz, literalmente como aparecen en `scripts.typecheck` y `scripts.test` de cada paquete. `tsc` no emitió salida en los nueve casos. Las líneas `ℹ` son el resumen de `node --test`.

| Paquete | Comando | Exit | Resultado |
|---|---|---:|---|
| learning-loop | `node toolchain/node_modules/typescript/bin/tsc -p packages/learning-loop/tsconfig.json` | 0 | Sin errores |
| learning-loop | `node --test "packages/learning-loop/test/**/*.test.ts"` | 0 | tests 51; pass 51; fail 0; skipped 0 |
| scorer | `node toolchain/node_modules/typescript/bin/tsc -p packages/scorer/tsconfig.json` | 0 | Sin errores |
| scorer | `node --test "packages/scorer/test/**/*.test.ts"` | 0 | tests 28; pass 28; fail 0; skipped 0 |
| decisions | `node toolchain/node_modules/typescript/bin/tsc -p packages/decisions/tsconfig.json` | 0 | Sin errores |
| decisions | `node --test "packages/decisions/test/**/*.test.ts"` | 0 | tests 82; pass 82; fail 0; skipped 0 |
| provenance | `node toolchain/node_modules/typescript/bin/tsc -p packages/provenance/tsconfig.json` | 0 | Sin errores |
| provenance | `node --test packages/provenance/test/` | 0 | tests 73; pass 73; fail 0; skipped 0 |
| curated-memory | `node toolchain/node_modules/typescript/bin/tsc -p packages/curated-memory/tsconfig.json` | 0 | Sin errores |
| curated-memory | `node --test "packages/curated-memory/test/**/*.test.ts"` | 0 | tests 60; pass 59; fail 0; skipped 1 |
| evals | `node toolchain/node_modules/typescript/bin/tsc -p packages/evals/tsconfig.json` | 0 | Sin errores |
| evals | `node --test "packages/evals/test/**/*.test.ts"` | 0 | tests 70; pass 70; fail 0; skipped 0 |
| handoff | `node toolchain/node_modules/typescript/bin/tsc -p packages/handoff/tsconfig.json` | 0 | Sin errores |
| handoff | `node --test "packages/handoff/test/**/*.test.ts"` | 0 | tests 76; pass 76; fail 0; skipped 0 |
| brain-hands | `node toolchain/node_modules/typescript/bin/tsc -p packages/brain-hands/tsconfig.json` | 0 | Sin errores |
| brain-hands | `node --test "packages/brain-hands/test/**/*.test.ts"` | 0 | tests 60; pass 60; fail 0; skipped 0 |
| proof-site | `node toolchain/node_modules/typescript/bin/tsc -p packages/proof-site/tsconfig.json` | 0 | Sin errores |
| proof-site | `node --test packages/proof-site/test/` | 0 | tests 84; pass 84; fail 0; skipped 0 |

**Comprobaciones de búsqueda.** `rg -n 'skip\(|todo\(|only\(|not implemented|NotImplemented|TODO|FIXME'` sobre `src` y `test` de los nueve paquetes solo devolvió `packages/curated-memory/test/contract.ts:171` (el `t.skip` de C-01). La búsqueda de `assert.ok(true)`, `assert.equal(true, true)`, `assert.deepEqual([], [])` y cuerpos vacíos de `test`/`it` no devolvió coincidencias. Los `catch` encontrados se inspeccionaron; los casos que afectan la recuperación se registran abajo. Las peticiones `fetch` observadas en tests se dirigen a servidores `127.0.0.1` o usan transportes inyectados; esto no prueba que cualquier ejecución futura con otra configuración sea inocua.

## Hallazgos

La severidad **alta** se reserva para una pieza que impide demostrar un requisito Must o construir el recorrido de Standing. Los huecos de integración se describen como tales: no son fallos de los contratos locales de los paquetes.

| ID provisional | Severidad | Descripción | Evidencia | Requisito relacionado |
|---|---|---|---|---|
| A-01 | alta | Falta el ensamblaje del producto: los paquetes no conectan invitación → continuidad → nivel/tope → servicio/pago → juicio → evento → Box → `/proof`. Los contratos aislados pasan, pero todavía no hay flujo Standing ejecutable de punta a punta. | `rg -n '^import .*@chicken-dinner/' packages --glob '*.ts'` dio **exit 1, sin coincidencias**; `packages/standing-core/README.md:40` declara fuera invitaciones, pagos, Box y persistencia; `packages/proof-site/README.md:151-152` deja pendiente publicar en Sprite y reconstruir hechos desde conectores. | FR-01..FR-10, FR-17, FR-19; ADR-018 |
| A-02 | alta | `decisions` aporta un cliente de decisiones genérico, pero no entrega el contrato de Outcome Judge de Standing (`c`, `r∈[0,1]`, `φ`, justificación y evento reproducible). El adapter tampoco está contrastado con Jev/gateway real. | `packages/decisions/src/types.ts:25-45` define `NoulAnswer`, `ChoiceAnswer` y `ScoreAnswer`; `packages/decisions/src/adapter-decisions.ts:61-103` solo los convierte a `JudgmentResult`; `packages/decisions/README.md:197-206` declara sin verificar la API y el gateway. | FR-03, FR-09, NFR-02; ADR-007 |
| A-03 | alta | El parser de `score` acepta cualquier número finito como respuesta válida. Una adaptación directa de ese valor a `r` violaría el rango `[0,1]`; falta normalización explícita antes de aplicar la regla. | `packages/decisions/src/adapter-decisions.ts:98-103`: solo comprueba `typeof score === 'number'` y `Number.isFinite(score)` y devuelve `answered`. `docs/standing/SRS.md:328-330` exige `r∈[0,1]`. | FR-03, FR-09; ADR-007 |
| A-04 | alta | El detector de continuidad solicitado no existe en `provenance`: hay tarjetas, contexto y transporte, pero ningún adapter de Pinecone que compare peticiones por relación y produzca una marca de fallo. | `packages/provenance/README.md:169-174`: «Cliente de Pinecone Nexus/KnowQL no implementado»; `docs/standing/SRS.md:317-319` exige comparación, umbral y descenso de lazo. | FR-08; ADR-008 |
| A-05 | alta | `/proof` no puede etiquetar cada fila como `real`, `sembrado` o `simulado`: el esquema cerrado no tiene `origin`/`evidenceState` y rechaza campos desconocidos. | `packages/proof-site/src/types.ts:65-71` enumera todos los campos de `Fact`; `packages/proof-site/src/validate.ts:19,111-118` impone esas claves; `docs/standing/SRS.md:396-406` exige etiqueta en cada fila. | FR-17, NFR-07; ADR-017 |
| A-06 | alta | `/proof` renderiza hechos declarados por el llamador, pero no genera ni exige los cinco controles negativos de Standing, el historial de topes, respuestas grabadas de Jev ni enlace al README. Puede mostrar «no hay fallos declarados» sin ejecutar esos controles. | `packages/proof-site/src/site.ts:17-28` solo monta rutas desde `FactsDocument`; `packages/proof-site/src/render.ts:166-176` filtra hechos ya recibidos y muestra «No hay fallos declarados»; `packages/proof-site/README.md:151-152` deja pendiente la fuente real; lista exigida en `docs/standing/SRS.md:396-405`. | FR-17, FR-20, NFR-06; ADR-017 |
| A-07 | alta | `brain-hands` aún no controla Sprites reales: su adapter HTTP habla un control plane propio y las pruebas usan un servidor falso. No acredita tres Sprites de dos cuentas ni el intercambio JSON Must. | `packages/brain-hands/README.md:94-96` dice expresamente que falta el adapter Fly y que `http.ts` no es la API de Sprites; `packages/brain-hands/README.md:51` describe el servidor falso; `docs/standing/SRS.md:417-423` exige la prueba entre cuentas. | FR-19, NFR-03; ADR-013 |
| A-08 | alta | La función heredada para líneas de diario omite el ID de evento y el juicio de Jev en la salida. Si se usa para Trust Journal, la línea no cumple la trazabilidad Must aunque incluya causa y término dominante. | `packages/standing-core/src/journal-line.ts:11-15` construye las tres variantes solo con `event.cause`, origen y término; `docs/standing/SRS.md:336-338,449-451` pide ID de evento y juicio en cada cambio. | FR-10, NFR-06; ADR-009 |
| B-01 | media | El timeout de `brain-hands` se comprueba **después** de esperar a que termine el handler; una ejecución colgada no queda interrumpida por el límite. | `packages/brain-hands/src/memory.ts:203-217` hace `await this.execHandler(...)` antes de medir `durationMs`; `packages/brain-hands/README.md:97` declara pendiente la cancelación real. | NFR-04; ADR-013 |
| B-02 | media | En el almacenamiento atómico, si falla reemplazar el archivo y también falla restaurar el backup, la segunda falla se descarta. Una lectura posterior puede devolver `null` aun cuando queda un backup, ocultando la ruta de recuperación. | `packages/curated-memory/src/storage.ts:122-132` contiene `catch {}` en la restauración; `packages/curated-memory/src/storage.ts:142-149` lee solo la ruta principal y trata `ENOENT` como vacío. | NFR-02, NFR-06 |
| B-03 | media | `evals` tiene precedencia de checks y controles negativos útiles, pero el juez HTTP es genérico y el adapter de conector real permanece pendiente; sus 70 tests no son prueba de un juicio Jev de Standing. | `packages/evals/README.md:104,123-128` distingue `JudgePort` por `fetch` del «Juez con connector real» pendiente; `packages/evals/test/runner.test.ts:174-215` cubre controles negativos locales. | FR-09, FR-17; ADR-007 |
| B-04 | media | `proof-site` valida que exista un objeto de evidencia, pero no comprueba el resultado referido por `ref`; un hecho puede declararse `verificado` por contenido suministrado sin ejecutar la prueba citada. La página necesita un productor/verificador de hechos del demo. | `packages/proof-site/src/validate.ts:138-158` comprueba presencia y forma de `evidence` y devuelve el `status` suministrado; `packages/proof-site/README.md:151-152` deja pendiente la fuente de conectores. | FR-17, NFR-14; ADR-017 |
| B-05 | media | El adapter de memoria de `brain-hands` responde éxito vacío a cualquier `exec` si no se inyecta un handler. Es un doble útil para contratos, pero puede fingir que el servicio ejecutó trabajo cuando se usa por omisión. | `packages/brain-hands/src/memory.ts:106-117`: `defaultExecHandler` devuelve `{ exitCode: 0, stdout: '', stderr: '' }` y el constructor lo selecciona por defecto. | FR-15, FR-19 |
| C-01 | baja | Hay un caso de contrato saltado para el adapter que no permite inyectar corrupción; el total verde es 59/60, no 60/60. La prueba específica del archivo sí existe. | `packages/curated-memory/test/contract.ts:169-179`: `t.skip('este adaptador no permite inyectar datos corruptos')`; salida del test: `ℹ tests 60`, `ℹ pass 59`, `ℹ skipped 1`; `packages/curated-memory/test/atomic-file.test.ts:43-56` prueba corrupción del archivo. | NFR-02 |
| C-02 | baja | `handoff` carece del README propio exigido por las reglas del repo; la API y tests existen, pero falta documentar límites para reutilizarlo. | `Test-Path packages/handoff/README.md` devolvió `False`; `AGENTS.md`, regla 8, pide README por paquete. | — |
| C-03 | baja | No se pudo obtener el conteo `npm run loc` solicitado por `AGENTS.md`: PowerShell bloquea `npm.ps1` y, con `npm.cmd`, el repo carece del script. El informe no inventa LoC del repo. | `npm run loc` → exit 1, `PSSecurityException`; `npm.cmd run loc` → exit 1, `Missing script: "loc"`; `package.json:1` solo define `typecheck`, `test`, `typecheck:all`, `test:all`. | — |

## Qué sirve para Standing

| Paquete | Dictamen | Razón |
|---|---|---|
| learning-loop | sobra | Es un ciclo de tarjetas y evocación para aprendizaje individual (`packages/learning-loop/README.md:5-12`), no el aprendizaje de lazos de FR-03. |
| scorer | sobra | Califica corridas de software y propone cambios a instrucciones tras tres fallos (`packages/scorer/README.md:3`); no es el Outcome Judge por relación de FR-09. |
| decisions | sirve con cambios | Puerto y transporte para juicios blandos; falta convertir la salida de Jev a `r`, `φ`, adopción y justificación verificadas para FR-09. |
| provenance | sirve con cambios | Tarjeta con significado, autoridad, política, frescura y fuente; falta continuidad por relación usando Pinecone para FR-08. |
| curated-memory | sirve con cambios | Fuentes y linaje ayudan a NFR-06; no almacena ni reproduce el Bond Store de FR-02. |
| evals | sirve con cambios | Checks deterministas y controles negativos ayudan a FR-17; falta suite Standing y juez de conector para FR-09. |
| handoff | sobra | Relevos de sesión no aparecen en el flujo Must; `sprite-runtime` cubre el despertar requerido por NFR-10. |
| brain-hands | sirve con cambios | Modelo de casa/worker y TTL puede apoyar FR-19/NFR-04; requiere adapter Fly real y control efectivo del tiempo. |
| proof-site | sirve con cambios | Render y servidor `/proof` ya funcionan; faltan etiquetas, hechos del flujo y controles obligatorios de FR-17. |

## Matriz FR/NFR

«Aporta» significa capacidad reutilizable inspeccionada en el catálogo/código, **no** requisito cumplido. La última columna distingue lo que todavía necesita Standing. Incluye paquetes fuera del área auditada para no confundir la ausencia de integración en estos nueve con ausencia total de código heredado.

| Requisito | Paquete(s) heredado(s) que aportan algo | Qué falta construir |
|---|---|---|
| FR-01 | `route-policy`, `policy`, `sprite-runtime` | Invite Gate: emisión/verificación de alcance, dueño, tope y vencimiento; rechazos sin crear lazo. |
| FR-02 | `standing-core`, `kv` | Persistir eventos y dueños en el disco del Sprite, recuperar/reproducir al despertar. |
| FR-03 | `standing-core`, `decisions`, `jev` | Cablear adopción y juicio normalizado a eventos reales; fijar parámetros PA-03. |
| FR-04 | `standing-core`, `policy`, `route-policy` | Aplicar el nivel a herramientas de la petición real y mostrar umbrales en `/proof`. |
| FR-05 | `standing-core`, `link-payments`, `policy` | Unir tope por contraparte con el ledger de pagos y aprobación sobre el techo. |
| FR-06 | `link-payments`, `sprites-gateway` | Ejecutar y demostrar la primera aprobación de Link por contraparte desde Sprite. |
| FR-07 | `standing-core`, `link-payments` | Registro de pagos posteriores dentro del tope con etiqueta «simulado». |
| FR-08 | `pinecone`, `provenance`, `temporal-facts` | Comparador de continuidad por relación, umbral, evento de fallo y descenso de nivel. |
| FR-09 | `jev`, `decisions`, `evals`, `standing-core` | Outcome Judge estructurado y grabado; normalizar `r`, `φ` y justificación; mostrar umbral. |
| FR-10 | `standing-core`, `box`, `blob`, `provenance` | Escritura de cada cambio en Box con ID de evento, juicio, valores y etiqueta. |
| FR-11 | `box`, `standing-core`, `curated-memory` | Leer edición humana de Box y convertirla en evento de corrección reproducible. |
| FR-12 | `standing-core`, `sprite-runtime`, `checkpoints` | Orquestar consolidación al dormir/despertar y crear checkpoint del estado persistido. |
| FR-13 | `checkpoints`, `standing-core` | Diff de la red de lazos contra checkpoint con causa de la poda, mostrado en demo. |
| FR-14 | `standing-core` | Integrar elección exploratoria en selección real de contraparte y fijar tasa. |
| FR-15 | `apify`, `sprites-gateway`, `policy` | Elegir Actor/servicio, ejecutar desde Sprite y comprobar inyección en datos. |
| FR-16 | `ollama-cloud`, `sprites-gateway`, `policy` | Razonamiento privado integrado al servicio y bitácora de procedencia. |
| FR-17 | `proof-site`, `evals`, `provenance`, `standing-core` | Alimentar `/proof` con cinco controles reales, causas, etiquetas y enlace al README. |
| FR-18 | `standing-core` | Archivo de eventos sembrados etiquetados y replay que alimente la demo; sin W manual. |
| FR-19 | `sprite-runtime`, `brain-hands`, `sprites-gateway` | Tres Sprites de dos cuentas, intercambio JSON comprobado y topología pública definida. |
| FR-20 | `proof-site` | README del producto con IA, estados, recortes y límites de evidencia. |
| FR-21 | `proof-site`, `sprite-runtime` | Repo público, demo/post con @flydotio y formulario por un remitente; evidencia externa. |
| NFR-01 | `sprites-gateway`, `box`, `pinecone`, `apify`, `ollama-cloud`, `link-payments`, `decisions` | Configurar solo gateway en producción e inspeccionar disco/entorno reales del Sprite. |
| NFR-02 | `standing-core`, `evals`, `decisions`, `jev`, `kv` | Replays offline con respuestas Jev grabadas y Bond Store durable; comparar W. |
| NFR-03 | `sprite-runtime`, `brain-hands` | Medir sueño real, evitar sondeo/conexiones persistentes y limitar URL pública. |
| NFR-04 | `context-meter`, `policy`, `brain-hands` | Medir gasto Fly real, cortar trabajo excedido y apagar Sprites tras demo. |
| NFR-05 | `standing-core`, `box` | Diario Box del producto revisado por persona ajena al código. |
| NFR-06 | `standing-core`, `provenance`, `decisions`, `proof-site` | Citar ID de evento, juicio y término en cada línea y fila; enlazar a evidencia. |
| NFR-07 | `standing-core`, `proof-site` | Campo y render de origen real/sembrado/simulado en cada fila y línea. |
| NFR-08 | `standing-core` | Pruebas de propiedad y replay de todo el flujo con semilla fija. |
| NFR-09 | `standing-core`, `kv` | Persistencia e instrumentación que recalcule solo el lazo afectado en el flujo real. |
| NFR-10 | `sprite-runtime`, `handoff` | Petición entre Sprites dormidos con timeout/reintento y prueba de cold wake. |
| NFR-11 | `link-payments`, `standing-core`, `policy` | Máquina de aprobación por contraparte y ensayo de demo con máximo dos aprobaciones. |
| NFR-12 | `proof-site` | Revisión de nombres visibles de producto y componentes en inglés neutro. |
| NFR-13 | `policy`, `route-policy`, `apify`, `brain-hands` | Aislar salida del Actor como datos y ejecutar control negativo de instrucción inyectada. |
| NFR-14 | `proof-site`, `scorer`, `evals` | Revisar README, pitch, post y descripción contra evidencia y límites de la tesis. |

**LoC añadidas:** `src` 0; `test` 0; solo se añadió este Markdown. El conteo del repositorio no estuvo disponible por C-03.
