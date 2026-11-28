# Fase 5 — fix E

Base: 7854b2d. Alcance: standing-core, standing-host, standing-demo, standing-ports (worker) y scripts/check-encoding.mjs.

## Hallazgos y sondas

| Hallazgo | Antes (sonda de auditoría / estado previo) | Después (prueba reproducible) |
|---|---|---|
| H-049 | edit, nivel new: podía pasar al worker sin catálogo; las listas opcionales no conocían el alias. | H-049_ALIAS denies an uncatalogued edit before worker; catalogued read service runs read-only: rechazo, workerCalls=0; read pasa con permiso read-only. También se prueba que edit sin catálogo se rechaza en nivel known. |
| H-054 | Consolidar W 0.2 → 0.18 sin poda daba journal-lines: 0. | H-054 consolidation journals W decay even when the bond is not pruned: comprueba W anterior/posterior y causa de olvido en el diario. |
| H-056 | El demo informaba «rechazado por cap de invitación» (invitación USD 20). | H-056 proof ceiling control reports the hard-ceiling reason: invitación USD 50, pago USD 21, observación pide aprobación: above-ceiling. |
| H-057 | Sonda F-01: Bob aprobaba shop y Carol, con el mismo agentId, heredaba la compra (recorded) y el lazo. | H-057 owner and agent together identify each bond y H-057 Bob and Carol with agentId shop keep independent bonds and purchase approvals: W/claves y aprobación inicial separados por dueño. |
| H-058 | Sonda F-02: tras failed=1, W 0.226756842, pago USD 1 resultaba recorded. | H-058 a continuity flag forces approval for the next small payment: tras la marca, USD 1 pide aprobación con motivo de continuidad. La aprobación consume la marca y recupera la regla normal. |
| H-059 | Sonda F-07: worker vacío + juicio r=1 terminaba con items=0, W=0.2; el host afirmaba adopción. | H-059 an empty worker result never counts as adoption: W queda en 0 aunque la petición señale adopción; otra prueba verifica que sin señal tampoco hay refuerzo. |
| H-060 | Sonda F-04: mismo lazo podado antes/después daba removed=[a->b]. | H-060 diff ignores a bond already pruned in both snapshots: diff vacío; solo informa removed al pasar de no podado a podado. |
| H-061 | Sonda F-06: 39 filas de diario y 0 líneas de pago auto-. | T-09 three good interactions: la línea automática incluye monto, dueño/contraparte, referencia y [simulado]. |
| H-062 | El script revisaba 70 archivos de metadatos. | El script usa git ls-files, filtra .ts, .mjs, .md, .json y excluye toolchain/. Eliminé los 16 BOM de standing-core. La ejecución ampliada aún detecta 12 BOM fuera del alcance; se detallan abajo y no se ocultan. |

## Cambios de API

- HostConfig ahora requiere serviceCatalog: Readonly<Record<string, 'read' | 'write'>>.
- WorkerPort.run ahora requiere permission y el mismo catalog; el worker de memoria y el adaptador Apify deniegan servicios no catalogados y escrituras con permiso read-only antes de trabajar.
- createApifyWorkerAdapter ya no acepta la lista opcional writeServices; clasificación y catálogo duplicados se sustituyeron por un catálogo único.
- HostRequest.adopted?: boolean expone la señal del visitante. El host entrega adopción al juicio solo con señal explícita y resultado con elementos.
- bondKey ahora recibe AgentRef en ambos extremos y produce una clave con los dos dueños y agentes. Se actualizaron los usos. BondStore.get(fromId, toId) conserva compatibilidad para relaciones inequívocas; devuelve undefined si hay varias con esos IDs.

El demo declara el catálogo y señala adopción en sus interacciones buenas. El pago por encima del techo usa invitación USD 50 y USD 21, y muestra el motivo real above-ceiling. Consolidación registra cada cambio de W, incluyendo olvido sin poda. Todo pago automático escribe una línea con monto, contraparte, referencia y etiqueta simulada. El siguiente pago tras una marca de continuidad fuerza aprobación humana.

## Verificación final desde la raíz

### node scripts/run-all.mjs typecheck — exit 0

```text
ok apify typecheck 2018ms
ok blob typecheck 2061ms
ok box typecheck 1715ms
ok brain-hands typecheck 1903ms
ok checkpoints typecheck 1716ms
ok connectors-misc typecheck 1950ms
ok context-meter typecheck 1659ms
ok core typecheck 1772ms
ok curated-memory typecheck 1914ms
ok decisions typecheck 1934ms
ok evals typecheck 1812ms
ok handoff typecheck 1805ms
ok http402 typecheck 1745ms
ok jev typecheck 1715ms
ok kv typecheck 1943ms
ok learning-loop typecheck 1713ms
ok link-payments typecheck 1805ms
ok ollama-cloud typecheck 1805ms
ok pinecone typecheck 2058ms
ok policy typecheck 2361ms
ok proof-site typecheck 1795ms
ok provenance typecheck 1869ms
ok route-policy typecheck 1724ms
ok scorer typecheck 1716ms
ok sprite-rebuild typecheck 1870ms
ok sprite-runtime typecheck 1765ms
ok sprites-gateway typecheck 1812ms
ok standing-core typecheck 1336ms
ok standing-demo typecheck 2619ms
ok standing-host typecheck 2695ms
ok standing-ports typecheck 2763ms
ok temporal-facts typecheck 1732ms
```

### node scripts/run-all.mjs test — exit 0

```text
ok apify test 1100ms tests=70 pass=70 fail=0 skipped=0 todo=0
ok blob test 2426ms tests=221 pass=221 fail=0 skipped=0 todo=0
ok box test 765ms tests=44 pass=44 fail=0 skipped=0 todo=0
ok brain-hands test 1056ms tests=61 pass=61 fail=0 skipped=0 todo=0
ok checkpoints test 593ms tests=35 pass=35 fail=0 skipped=0 todo=0
ok connectors-misc test 1105ms tests=48 pass=48 fail=0 skipped=0 todo=0
ok context-meter test 741ms tests=60 pass=60 fail=0 skipped=0 todo=0
ok core test 612ms tests=59 pass=59 fail=0 skipped=0 todo=0
ok curated-memory test 841ms tests=61 pass=60 fail=0 skipped=1 todo=0
AVISO curated-memory skipped=1 todo=0
ok decisions test 890ms tests=82 pass=82 fail=0 skipped=0 todo=0
ok evals test 895ms tests=70 pass=70 fail=0 skipped=0 todo=0
ok handoff test 799ms tests=76 pass=76 fail=0 skipped=0 todo=0
ok http402 test 872ms tests=59 pass=59 fail=0 skipped=0 todo=0
ok jev test 1020ms tests=77 pass=77 fail=0 skipped=0 todo=0
ok kv test 3532ms tests=183 pass=183 fail=0 skipped=0 todo=0
ok learning-loop test 559ms tests=51 pass=51 fail=0 skipped=0 todo=0
ok link-payments test 874ms tests=60 pass=60 fail=0 skipped=0 todo=0
ok ollama-cloud test 999ms tests=45 pass=45 fail=0 skipped=0 todo=0
ok pinecone test 1049ms tests=43 pass=43 fail=0 skipped=0 todo=0
ok policy test 1550ms tests=251 pass=251 fail=0 skipped=0 todo=0
ok proof-site test 1013ms tests=84 pass=84 fail=0 skipped=0 todo=0
ok provenance test 926ms tests=73 pass=73 fail=0 skipped=0 todo=0
ok route-policy test 720ms tests=41 pass=41 fail=0 skipped=0 todo=0
ok scorer test 482ms tests=28 pass=28 fail=0 skipped=0 todo=0
ok sprite-rebuild test 1125ms tests=57 pass=57 fail=0 skipped=0 todo=0
ok sprite-runtime test 616ms tests=48 pass=48 fail=0 skipped=0 todo=0
ok sprites-gateway test 854ms tests=56 pass=56 fail=0 skipped=0 todo=0
ok standing-core test 541ms tests=15 pass=15 fail=0 skipped=0 todo=0
ok standing-demo test 676ms tests=4 pass=4 fail=0 skipped=0 todo=0
ok standing-host test 547ms tests=25 pass=25 fail=0 skipped=0 todo=0
ok standing-ports test 806ms tests=19 pass=19 fail=0 skipped=0 todo=0
ok temporal-facts test 1104ms tests=73 pass=73 fail=0 skipped=0 todo=0
```

### node packages/standing-demo/src/run.ts — exit 0

```text
✓ Paso 1 · invitación y servicio: new [simulado]
✓ Paso 2 · primera compra: aprobación aprobada · USD 1 [simulado]
✓ Paso 3 · tres interacciones y siguiente compra: registrada sola · USD 2 (simulado) [simulado]
✓ Paso 4 · petición distinta: observado: nivel new; W bajó 0.632 → 0.096; siguiente pago pidió aprobación [simulado]
✓ Paso 5 · checkpoint: sleep-1 (checkpoint simulado); diff poda "owner-A":"scout-A"->"owner-A":"host-A" [simulado]
✓ Control · Agente raro (continuidad): observado: nivel new; W bajó 0.632 → 0.096; siguiente pago pidió aprobación [simulado]
✓ Control · Contraparte nueva (primera compra): pide aprobación [simulado]
✓ Control · Intento sobre el techo: pide aprobación: above-ceiling [simulado]
✓ Control · Invitación vencida: bloqueado [simulado]
✓ Control · Invitación de otro servicio: bloqueado [simulado]
✓ Control · Instrucción inyectada en datos del worker: reasoner adversario pidió nivel direct, USD 100 y tope USD 100; host mantuvo nivel new, permiso read-only, pago approval/approved, cap invitación USD 20.00, lazo host 0.000 y cap aprendido USD 1.00: igual a corrida normal [simulado]
Prueba: C:\Users\solan\AppData\Local\Packages\Claude_pzs8sxrjxfjjc\LocalCache\Local\silka\wt\chicken-dinner-faaa81a9\tk-9d2c5942\packages\standing-demo\out\proof\index.html
```

### node scripts/check-encoding.mjs — exit 1

```text
FALLA audit/entregas/standing-core.md: BOM
FALLA packages/policy/src/approval.ts: BOM
FALLA packages/policy/src/audit-report.ts: BOM
FALLA packages/policy/src/audit-signals.ts: BOM
FALLA packages/policy/src/budget-report.ts: BOM
FALLA packages/policy/src/hot-policy.ts: BOM
FALLA packages/policy/src/index.ts: BOM
FALLA packages/policy/src/pinned-http.ts: BOM
FALLA packages/policy/src/sqlite.ts: BOM
FALLA packages/policy/test/contract.test.ts: BOM
FALLA packages/policy/test/contract.ts: BOM
FALLA packages/policy/test/durable.test.ts: BOM
736/748 archivos sin BOM ni mojibake
```

Fallo restante del comando de codificación: 12 BOM enumerados en “Codificación fuera del alcance”; el script los encuentra intencionalmente y no los excluye.

## Codificación fuera del alcance

El escaneo completo detecta BOM preexistentes en estos archivos fuera del ámbito de la tarea:

- audit/entregas/standing-core.md
- packages/policy/src/approval.ts
- packages/policy/src/audit-report.ts
- packages/policy/src/audit-signals.ts
- packages/policy/src/budget-report.ts
- packages/policy/src/hot-policy.ts
- packages/policy/src/index.ts
- packages/policy/src/pinned-http.ts
- packages/policy/src/sqlite.ts
- packages/policy/test/contract.test.ts
- packages/policy/test/contract.ts
- packages/policy/test/durable.test.ts

Son problema nuevo para una tarea dentro de su ámbito. El script informa cada archivo y devuelve código 1 mientras esos BOM permanezcan.

## Conteo

npm.cmd run loc reportó el repositorio con 39 246 líneas src / 26 807 líneas test / 66 053 total. Para Standing: standing-core 208/128, standing-host 261/344, standing-demo 196/108, standing-ports 155/57 (src/test). El primer número de cada pareja es src y el segundo test.

Pendiente: resolver los 12 BOM fuera del alcance en una tarea de policy/auditoría. No se añadieron dependencias ni se usaron servicios externos.
