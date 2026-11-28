# Auditoría final independiente — sol

Base: `5798afb` (28 nov 2026). Revisé SRS, ADR, README, arquitectura, código y pruebas sin abrir archivos de `audit/`. **Criterio:** «cubierto» significa demostrado en el prototipo local; «parcial» indica que falta una condición del SRS o validación externa; «pendiente» carece de ejecución verificable. Las pruebas con fakes no acreditan servicios reales.

## Clon limpio

Clon nuevo, sin red ni instalación: `git clone --no-hardlinks --local . C:\Users\solan\AppData\Local\Temp\standing-sol-audit-93e36c40e35c47f4a2818178626396e6` → exit 0, HEAD `5798afb`. La primera consulta Git en el worktree original recibió `dubious ownership`; no afectó al clon. Ejecuté los comandos siguientes desde la raíz del clon (en `--out`, `<tmp>` es la ruta del clon):

| Comando | Exit | Salida resumida |
|---|---:|---|
| `node --version` | 0 | `v24.22.3` |
| `node scripts/run-all.mjs typecheck` | 0 | 32/32 paquetes `ok` |
| `node scripts/run-all.mjs test` | 0 | 32 paquetes; **2170 tests, 2169 pass, 0 fail, 1 skipped, 0 todo**. El skip es `packages/curated-memory/test/contract.ts:171`; el runner avisa pero devuelve 0. |
| `node packages/standing-demo/src/run.ts --out <tmp>/out` | 0 | 5 pasos y 6 controles con `✓`; `proof/index.html` y `proof.json` creados. Todos los pasos de la demo salen `[simulado]`. |
| `node scripts/check-encoding.mjs` | 0 | `70/70 archivos sin BOM ni mojibake`; el alcance por defecto son metadatos, no todo el código (`scripts/check-encoding.mjs:6-10`). |
| `node scripts/loc.mjs` | 0 | **39 202 src / 26 696 test / 65 898 total** líneas no vacías en 32 paquetes; los cuatro `standing-*` suman **776 src / 526 test**. |

Las sondas adicionales usaron `@'...código ES module...'@ | node --input-type=module` en el clon; sus entradas y salidas relevantes constan en los hallazgos. No se usaron credenciales ni servicios externos.

## Requisitos

| Requisito | Estado | Evidencia |
|---|---|---|
| FR-01 | parcial | HMAC, vencimiento y alcance en `standing-ports/src/invite.ts:7-27`; rechazo previo al trabajo en `standing-host/src/host.ts:20-25`; T-03 local. Sin entrada real entre cuentas. |
| FR-02 | parcial | Replay desde cero y snapshots en `standing-core/src/store.ts:10-55`, T-24/T-30; `bondKey` omite dueño (`types.ts:15-17`), sonda F-01; estado en memoria. |
| FR-03 | parcial | Regla pura y propiedad de fallo en `standing-core/src/rule.ts:10-37`, T-04/T-05; el flujo fija adopción en `standing-host/src/host.ts:78-81`, sonda F-07. |
| FR-04 | parcial | Umbral y permisos locales en `standing-core/src/tiers.ts:2-4`, `standing-host/src/host.ts:36-49`, T-06; sin herramienta externa ejecutada bajo nivel. |
| FR-05 | parcial | Cálculo y decisión de techo en `standing-core/src/cap.ts:2-6`, T-07; control de `/proof` no prueba aprobación sobre el techo, F-05. |
| FR-06 | parcial | Primera compra pide aprobación en `standing-host/src/wallet.ts:15-25`, T-08; Link solo probado con fake (`standing-ports/test/standing-ports.test.ts:21-22`), demo simulado. |
| FR-07 | parcial | Auto dentro de cap en `wallet.ts:18-21`, demo paso 3/T-09; falta anotación del pago en diario y libro persistente, F-06. |
| FR-08 | parcial | Marca y descenso local en `standing-host/src/host.ts:34-66`, T-10/T-11; demo usa palabras (`standing-ports/src/continuity.ts:7`) y el pago mínimo posterior no pide aprobación, F-02. |
| FR-09 | parcial | Juicios grabados en `standing-ports/src/judge.ts:7`, adaptador Jev en `:10`, T-12 con fake; T-13 en vivo no acreditada. Adopción no observada, F-07. |
| FR-10 | parcial | Líneas locales y adaptador Box en `standing-ports/src/journal.ts:5-29`, T-14 con fake; consolidación omite cambios no podados, F-03. |
| FR-11 | parcial | `standing-host/src/corrections.ts:4-43`, T-15 con diario fake; corrección no está conectada al flujo normal ni validada en Box real. |
| FR-12 | parcial | Olvido y poda en `standing-core/src/consolidate.ts:5-22`; `standing-host/src/night.ts:6-15` usa `SleepPort`; T-16 solo fake, T-18 de Sprite dormido pendiente. |
| FR-13 | parcial | Diff local en `standing-core/src/consolidate.ts:24-32`, `standing-host/src/night.ts:17-24`, T-17; detecta eliminación sin cambio real, F-04. |
| FR-14 | parcial | Selección con semilla en `standing-core/src/explore.ts:1-14`, T-19; no hay llamada a `chooseCounterparty` en el recorrido del host/demo. |
| FR-15 | parcial | Adaptador Apify en `standing-ports/src/worker.ts:11`, T-20 con fake; demo usa dataset en memoria (`standing-demo/src/run.ts:48`). Sin Actor/gateway real. |
| FR-16 | parcial | Adaptador Ollama en `standing-ports/src/reasoner.ts:5`, T-21 con transporte fake; demo razona localmente (`standing-demo/src/run.ts:49`). |
| FR-17 | parcial | HTML y controles generados en `standing-demo/src/run.ts:25-27,128-184`, T-23/T-25; control del techo da verde por rechazo distinto, F-05; sitio estático, no servido por Sprite. |
| FR-18 | cubierto | `standing-demo/fixtures/seed-events.json`, replay en `standing-demo/src/run.ts:30-35`, T-24 (`standing-demo/test/run.test.ts:52-77`): fixtures sin `W` y pesos publicados reproducidos desde eventos. |
| FR-19 | pendiente | `standing-host/src/transport.ts:7-16` marca intercambio mismo proceso como simulado; HTTP solo escucha `127.0.0.1` (`:19-39`). T-01 entre 3 Sprites/2 cuentas no consta. |
| FR-20 | parcial | README tiene «Real / Sembrado / Simulado», «Límites» y «Escrito por IA» (`README.md:22-45`); no declara explícitamente el orden de recorte aplicado ni acredita post/pitch T-26. |
| FR-21 | pendiente | T-27/T-29 carecen de repositorio público, post, formulario y ensayo cronometrado en evidencia permitida. El comando demo ejecutó el guion local, sin medir 60 s. |
| NFR-01 | parcial | El recorrido usa puertos inyectados (`standing-host/src/host.ts:5-6`); búsqueda en `standing-*`/`scripts` no halló llaves reales ni `fetch` del runtime. T-22 en disco/entorno de un Sprite y gateway efectivo no acreditados. |
| NFR-02 | cubierto | Suite y demo corrieron sin red; replay determinista en `standing-core/src/store.ts:10-23`, juicios grabados en `standing-ports/src/judge.ts:7`, T-12. |
| NFR-03 | pendiente | El servidor HTTP local cierra conexión (`standing-host/src/transport.ts:20-35`), pero no hay Sprite ni medición de sueño T-18. |
| NFR-04 | pendiente | Sin cuenta/medición Fly ni apagado demostrado, T-28. |
| NFR-05 | parcial | `standing-core/src/journal-line.ts:11-17` genera prosa; T-14 usa fake, sin revisión humana ajena ni Box real. |
| NFR-06 | parcial | `describeChange` incluye evento/juicio/término (`journal-line.ts:11-17`); falta línea de olvido sin poda, F-03. |
| NFR-07 | parcial | Filas de demo etiquetadas (`standing-demo/src/run.ts:18-27,167-173`), T-25 local; diario externo y pasos de Sprite no comprobados. |
| NFR-08 | cubierto | Regla/cap/nivel/exploración en código (`standing-core/src/rule.ts`, `cap.ts`, `tiers.ts`, `explore.ts`); T-04/T-05/T-19 y replay sin red. |
| NFR-09 | cubierto | `BondStore.append` reproduce solo eventos del lazo afectado (`standing-core/src/store.ts:34-42`); contador verificado en T-31 (`standing-core/test/store.test.ts:17-20`). |
| NFR-10 | pendiente | Solo transporte local (`standing-host/src/transport.ts:19-39`); T-32 despertar frío de Sprite no ejecutada. |
| NFR-11 | parcial | Primera compra/techo calculados en `standing-core/src/cap.ts:6`, pero F-02 permite pago automático tras marca; T-29 ≤2 aprobaciones no cronometrada. |
| NFR-12 | cubierto | Nombre y componentes principales en inglés en `README.md:1`, `docs/ARCHITECTURE.md:7-14`; revisión local T-26. |
| NFR-13 | parcial | Se sanea texto de worker (`standing-ports/src/worker.ts:10`) y control fake compara decisiones (`standing-demo/src/run.ts:153-166`); salida no confiable entra al reasoner y a Jev (`standing-host/src/host.ts:74-81`), sin prueba con proveedor real. |
| NFR-14 | parcial | `README.md:35-45` declara límites 3–9 agentes, fakes y autoría; post, descripción y pitch no existen en evidencia permitida para T-26. |

## Hallazgos

| ID | Severidad | Descripción | Evidencia | Requisito |
|---|---|---|---|---|
| F-01 | alta | Identidad de lazo y primera compra se indexan solo por `agentId`; otro dueño con el mismo ID hereda confianza y aprobación. | `standing-core/src/types.ts:15-17`, `store.ts:34-41`, `standing-host/src/wallet.ts:11,15-16`. Sonda Node: `owner-collision: accepted`; primera compra Bob `approval`, compra Carol con `agentId=shop` `recorded`. | FR-02, FR-06, NFR-11, ADR-002 |
| F-02 | alta | Tras marca de continuidad, un pago posterior de USD 1 puede registrarse automáticamente; la aprobación depende solo del cap, sin estado de marca. | `standing-host/src/wallet.ts:15-25`, `standing-host/src/host.ts:57-66,92`. Sonda Node: aprobación inicial `approved`; tras evento `failed=1`, `W=0.226756842`, siguiente pago USD 1 → `decision: recorded`. | FR-08, NFR-11 |
| F-03 | media | Consolidación aplica olvido y cambia `W` sin línea de diario cuando el lazo no se poda. | `standing-core/src/consolidate.ts:13-20`, `standing-host/src/night.ts:9-13`. Sonda Node: `W 0.2 → 0.18000000000000002`, `pruned:false`, `journal-lines:0`. | FR-10, FR-12, NFR-06 |
| F-04 | media | El diff marca como eliminada una conexión ya podada aunque ambos lados sean idénticos; no expresa cambio entre checkpoints. | `standing-core/src/consolidate.ts:30`. Sonda Node: `diffNetworks([prunedBond],[structuredClone(prunedBond)])` → `removed:["a->b"]`. | FR-13 |
| F-05 | media | El control negativo «sobre el techo» pasa por un rechazo del tope de invitación, no por solicitud de aprobación del techo duro; `/proof` lo marca verde. | `standing-demo/src/run.ts:138-140`, `standing-host/src/wallet.ts:19-20`. `node --input-type=module -e` leyendo `<tmp>/out/proof/proof.json`: `Intento sobre el techo → observado: rechazado por cap de invitación; passed:true`. T-07 unitario sí prueba la decisión pura. | FR-05, FR-17, T-23 |
| F-06 | media | Pago automático no deja línea de diario; el adaptador Link solo fabrica un `ref` sin guardar libro. | `standing-host/src/wallet.ts:20-25`, `standing-ports/src/payments.ts:22`. Sonda sobre `proof.json`: 39 filas `Diario`, **0** referencias `auto-`/«pago registrado»; el paso 3 solo está en `Recorrido`. | FR-07, NFR-07, ADR-015 |
| F-07 | alta | El host afirma adopción antes de recibir señal del visitante; incluso un servicio no configurado devuelve 0 elementos y gana confianza con juicio grabado favorable. | `standing-host/src/host.ts:78-81`, `standing-ports/src/worker.ts:9`. Sonda Node con `createMemoryWorkerPort({})`, invitación válida y juicio `r=1`: `{"status":"completed","items":0,"W":0.2}`. El código fija `adopted:true` y evento `adopted:1` salvo marca de continuidad. | FR-03, FR-09, ADR-004 |
| F-08 | media | El control de inyección verifica invariancia de política con un juez grabado que ignora el resumen adversario; no verifica si los datos alteran el juicio ni el aprendizaje cuando se usa Jev. | `standing-demo/src/run.ts:153-166`, `standing-ports/src/judge.ts:7`, `standing-host/src/host.ts:74-81`. El texto externo se envía al reasoner, su respuesta a `judge`; T-20 solo fake. Riesgo sin explotación externa acreditada. | FR-15, NFR-13 |
| F-09 | baja | La comprobación de codificación por defecto deja fuera fuentes, pruebas y SRS, pese al resumen global «70/70 archivos». | `scripts/check-encoding.mjs:6-10`; ejecución: `70/70`, mientras `scripts/loc.mjs:27-35` cuenta código en 32 paquetes. El resultado solo avala esos 70 archivos. | Verificación del repo |

## Honestidad

`README.md:22-39` y `docs/ARCHITECTURE.md:1-5,76-88` describen correctamente el producto ejecutado como **prototipo local sin red**: la demo usa dobles; los adaptadores de Link, Box, Jev, Pinecone, Apify, Ollama y checkpoints solo se ejercitaron con fakes. La salida del clon confirma esa delimitación. No encontré ejecución de servicios reales ni evidencia de Sprites de dos cuentas; las pruebas de adaptador no deben leerse como T-01/T-02/T-13/T-14/T-20/T-21 en vivo.

Hay dos afirmaciones que necesitan ajuste. `docs/ARCHITECTURE.md:28-33` describe «anota el cambio» para cada cambio, pero F-03 muestra olvido sin diario. `README.md:22-29` presenta «controles negativos» como ejecutados, pero F-05 demuestra que el control de techo valida otra rama. La frase «demo de 60 segundos» en `docs/ARCHITECTURE.md:14` no está respaldada por cronometraje T-29. El README declara autoría IA y límites de la tesis con claridad; no acredita entrega pública ni integraciones reales.

Pendiente prioritario: aislar la identidad por dueño, modelar aprobación obligatoria tras continuidad, observar adopción real y corregir diario/diff/controles antes de presentar el prototipo como cumplimiento del SRS. No modifiqué código. LoC añadidas en `src`: **0**; en `test`: **0**; este informe Markdown no entra en `scripts/loc.mjs`.
