# Verificación independiente, fase 4

Verificador: sol. Código revisado: `76dd3ce9f21e74c5d4a2b59ce584d5dea8d9c98f` frente a `a52c99c`. No se modificó código ni se usó red. En este informe **CERRAR** significa que la corrección concreta del hallazgo está demostrada localmente; no acredita la integración con proveedores externos. Los hallazgos que ya estaban abiertos no se convierten en cerrados por el éxito de la suite.

## Clon limpio

Desde el worktree, con `git -c safe.directory=<ruta del worktree>` por la diferencia de propietario del sandbox:

```powershell
$tmp = Join-Path ([System.IO.Path]::GetTempPath()) 'standing-verify-3b2d219ed5ba4c1c8c502ffda7c28b79'
$clean = Join-Path $tmp 'clean'
git -c safe.directory=<ruta del worktree> clone --no-hardlinks -- . $clean
git -C $clean rev-parse HEAD
git -C $clean status --short
Set-Location $clean
node --version
node scripts/run-all.mjs typecheck
node scripts/run-all.mjs test
node packages/standing-demo/src/run.ts --out (Join-Path $tmp 'out')
node scripts/check-encoding.mjs
```

Salidas observadas: clone exit **0**, 981 archivos copiados; `rev-parse` = `76dd3ce9f21e74c5d4a2b59ce584d5dea8d9c98f`; `status --short` vacío. `node --version` = `v24.22.3`, exit **0**. `typecheck` = **32/32 paquetes ok**, exit **0**. `test` = **32/32 paquetes ok, 2 159 tests, 2 158 pass, 0 fail, 1 skipped, 0 todo**, exit **0**. La demo = exit **0**, cinco pasos y seis controles impresos como ✓, `out/proof/index.html` (15 641 bytes) y `proof.json` (33 409 bytes). `check-encoding` = `70/70 archivos sin BOM ni mojibake`, exit **0**. Son resultados del clon, no del árbol que contiene este informe. Ningún comando instaló paquetes.

| Paquete | Typecheck | Tests clon: total/pass/skip | Base: total/pass/skip |
|---|---:|---:|---:|
| apify | ok | 70/70/0 | 70/70/0 |
| blob | ok | 221/221/0 | 221/221/0 |
| box | ok | 44/44/0 | 44/44/0 |
| brain-hands | ok | 61/61/0 | 60/60/0 |
| checkpoints | ok | 35/35/0 | 35/35/0 |
| connectors-misc | ok | 48/48/0 | 48/48/0 |
| context-meter | ok | 60/60/0 | 60/60/0 |
| core | ok | 59/59/0 | 59/59/0 |
| curated-memory | ok | 61/60/1 | 60/59/1 |
| decisions | ok | 82/82/0 | 82/82/0 |
| evals | ok | 70/70/0 | 70/70/0 |
| handoff | ok | 76/76/0 | 76/76/0 |
| http402 | ok | 59/59/0 | 59/59/0 |
| jev | ok | 77/77/0 | 77/77/0 |
| kv | ok | 183/183/0 | 182/182/0 |
| learning-loop | ok | 51/51/0 | 51/51/0 |
| link-payments | ok | 60/60/0 | 60/60/0 |
| ollama-cloud | ok | 45/45/0 | 45/45/0 |
| pinecone | ok | 43/43/0 | 43/43/0 |
| policy | ok | 251/251/0 | 251/251/0 |
| proof-site | ok | 84/84/0 | 84/84/0 |
| provenance | ok | 73/73/0 | 73/73/0 |
| route-policy | ok | 41/41/0 | 41/41/0 |
| scorer | ok | 28/28/0 | 28/28/0 |
| sprite-rebuild | ok | 57/57/0 | 57/57/0 |
| sprite-runtime | ok | 48/48/0 | 48/48/0 |
| sprites-gateway | ok | 56/56/0 | 56/56/0 |
| standing-core | ok | 13/13/0 | nuevo |
| standing-demo | ok | 3/3/0 | nuevo |
| standing-host | ok | 12/12/0 | nuevo |
| standing-ports | ok | 15/15/0 | nuevo |
| temporal-facts | ok | 73/73/0 | 73/73/0 |

La tabla transcribe las líneas `ok <paquete> typecheck` y `ok <paquete> test ... tests=... pass=... fail=0 skipped=... todo=0` de los dos comandos anteriores. Para el trabajo adicional `npm run loc` no llegó a ejecutarse: PowerShell bloqueó `npm.ps1` (`PSSecurityException`, `LASTEXITCODE` vacío). `npm.cmd run loc` sí dio exit **0** y `TOTAL src=39126 test=26562`; no se interpretó el primer intento como éxito.

## Veredictos

Se inspeccionaron los 27 registros en `resuelto-por-verificar`. Los comandos de inspección fueron `rg -n '^'` sobre los archivos citados, `rg -n` de los patrones indicados y `git diff a52c99c..HEAD -- . ':!toolchain/'`; las salidas relevantes se resumen en cada fila. Las sondas adicionales usaron `node --input-type=module -` con código por stdin en el clon, exit 0 salvo donde se consigna una excepción esperada.

| Hallazgo | Veredicto | Evidencia |
|---|---|---|
| H-001 | CERRAR | `rg -n 'workspaces|typecheck|test' package.json scripts/run-all.mjs` → raíz con workspaces y runner; clon: 32 typechecks y 32 suites, exit 0. |
| H-002 | CERRAR | `Test-Path toolchain/node_modules/typescript/bin/tsc` → True; clon sin instalar: 32/32 typechecks, exit 0. |
| H-003 | REABRIR | `rg -n 'loc' docs/ARCHITECTURE.md package.json` → ARCHITECTURE:73 y :84 dicen que `npm run loc` está pendiente/no declarado; `package.json:1` sí lo declara y `npm.cmd run loc` exit 0. Documentación contradictoria. |
| H-004 | CERRAR | `rg -n 'http402|x402' docs/ARCHITECTURE.md packages/http402/README.md` → ARCHITECTURE:57,69 y README:1 lo separan explícitamente de Standing. El paquete heredado permanece, como se acordó; no aparece en el recorrido de `standing-host/src`. |
| H-005 | REABRIR | `rg -n '^' packages/standing-host/src/host.ts packages/standing-demo/src/run.ts` → host:59 solo describe el pago, sin llamar a billetera; demo:56,68,80,90,91 enlaza `wallet.pay/learn` a mano. `run.ts:34-42` usa únicamente dobles. Existe recorrido local, pero no el ensamblaje operativo invitación → servicio → pago → juicio → evento/diario exigido por el hallazgo y FR-01..FR-21. |
| H-009 | CERRAR | `rg -n 'sembrado|simulado|describeChange' packages/standing-core/src/journal-line.ts` → :11-17 emite etiquetas españolas; suite standing-core 13/13. |
| H-011 | CERRAR | `rg -n 'T-05b|for \(let i|failed: 0' packages/standing-core/test/rule.test.ts` → :16-24 añade 600 casos sin fallo, rango y adopción; 13/13. |
| H-014 | CERRAR | `rg -n '"loc"' package.json` → script presente; `npm.cmd run loc` → exit 0, totales separados `src=39126 test=26562`. |
| H-015 | CERRAR | `rg -n -F 'C:/Users' AGENTS.md README.md docs/ARCHITECTURE.md packages -g README.md -g package.json -g tsconfig.json` → sin coincidencias, exit 1 de `rg`; clon typecheck 32/32. Las rutas históricas en `audit/entregas` son salidas archivadas, no instrucciones ejecutables. |
| H-019 | CERRAR | `git diff ... -- packages/kv/src/adapters/sqlite.ts packages/kv/test/sqlite.test.ts` → catch ahora llama `onSweepError` o `console.error`; test inyecta rechazo y observa el error (:117-139); kv 183/183. |
| H-021 | CERRAR | `rg -n '^' packages/standing-ports/src/journal.ts` → :17-28 lista/sube líneas y vuelve a descargar archivos y correcciones de Box; test de Box con archivo humano añadido en `standing-ports.test.ts:25`; 15/15. Gateway real sigue sin verificar (H-016). |
| H-025 | REABRIR | `rg -n '^' packages/standing-ports/src/judge.ts` → :9 fabrica `rationale` como `score ...; confidence ...`, sin justificación devuelta por Jev. Sonda con respuesta de cliente que incluía razonamiento: salida `{"r":1,"failed":false,"rationale":"score 2; confidence 0.9","origin":"real"}`. El contrato tipado existe, pero FR-09 pide justificación del juicio. |
| H-027 | CERRAR | `rg -n 'createPineconeContinuityAdapter|remember|check' packages/standing-ports/src/continuity.ts` → :8 implementa upsert y búsqueda; contrato completo contra servidor fake en `standing-ports.test.ts:26`; 15/15. Pinecone real no probado. |
| H-028 | CERRAR | `rg -n 'ProofRow|label: label|toda fila' packages/standing-demo/src/run.ts packages/standing-demo/test/run.test.ts` → esquema propio con `origin` y `label` (:18, :46-49), test :30 exige etiqueta en todas las filas; demo exit 0. |
| H-029 | CERRAR | `rg -n 'Control negativo|Tope|Jev|README.md|writeFile' packages/standing-demo/src/run.ts` → :25-27, :70-79, :113-147 genera historial, seis controles, juicios y enlace; demo crea HTML y JSON. Es una prueba **estática** local, no endpoint en Sprite; el alcance real continúa en H-030/H-005. |
| H-031 | CERRAR | `rg -n 'evento |juicio Jev|describeChange' packages/standing-core/src/journal-line.ts packages/standing-host/src/host.ts` → journal-line:11-17 incluye ID y juicio cuando se pasa; host:71-72 los pasa, test host:97 lo comprueba; 12/12. |
| H-033 | CERRAR | `git diff ... -- packages/curated-memory/src/storage.ts packages/curated-memory/test/atomic-file.test.ts` → storage: restauración fallida lanza `AggregateError` con ambos errores; test nuevo :109-149 lo comprueba; 61 tests, 60 pass, 1 skipped preexistente. |
| H-035 | REABRIR | `rg -n 'rareObserved|suspicious|addControl' packages/standing-demo/src/run.ts` → :87, :115 y :129-130 convierten una marca o booleano `suspicious` en “bloqueado”. Sonda real del clon: `status:"completed"`, `flagged:true`, `reasoningContainsInjection:true`. El control se declara pasado sin comprobar denegación ni ausencia de instrucción en el razonador. |
| H-036 | CERRAR | `git diff ... -- packages/brain-hands/src/memory.ts packages/brain-hands/test/memory.test.ts` → sin handler lanza `BrainHandsError(provider_failed)`; prueba nueva verifica rechazo; 61/61. |
| H-037 | CERRAR | `Test-Path packages/handoff/README.md` → True; `rg -n '^' packages/handoff/README.md` → contenido de uso y límites. |
| H-038 | REABRIR | `rg -n '^' packages/standing-ports/test/contract.ts packages/standing-ports/test/standing-ports.test.ts` → Jev entra en `judgeContract` (:23), pero ese contrato solo comprueba rechazo de un ID inexistente (`contract.ts:9`); el fake Jev del test solo devuelve respuesta inválida. No hay aserción de un juicio Jev válido con `r`, `failed`, `rationale`; la cobertura de Judge sigue parcial. |
| H-039 | CERRAR | `rg -n 'testing\.ts' packages/standing-ports/src` → sin coincidencias (exit 1); `payments.ts:1` importa solo tipo de `index.ts`; 15/15. |
| H-041 | CERRAR | `rg -n '^' packages/standing-host/src/corrections.ts` → :25-29 descarta lazo inexistente antes de las expresiones fallback :31-32; test host:115-121 confirma sin lazo ni dueño inventado. El fallback textual queda inalcanzable en esa rama. |
| H-042 | CERRAR | `rg -n 'formatJournalLine|match\(' packages/standing-ports/src/journal.ts packages/standing-host/test/standing-host.test.ts` → journal:5 quita etiqueta terminal antes de agregar una; test host:96,112,139 exige una sola; 12/12. |
| H-044 | CERRAR | `rg -n 'snapshot|replay|finalWeight' packages/standing-demo/src/run.ts packages/standing-demo/test/run.test.ts` → demo:139-143 publica estados finales; test:57-70 reproduce snapshots de host y wallet desde cero y exige cambio respecto a sembrados; 3/3. |
| H-045 | CERRAR | `rg -n 'checkpoint simulado|Consolidación nocturna' packages/standing-demo/src/run.ts packages/standing-demo/test/run.test.ts` → :108-110 separa checkpoint simulado de cálculo local real; test:79-97 verifica ambos rótulos; 3/3. |
| H-047 | CERRAR | `node scripts/check-encoding.mjs` en clon → `70/70 archivos sin BOM ni mojibake`, exit 0. |

## Nuevos hallazgos

| ID provisional | Severidad | Descripción | Evidencia | Requisito |
|---|---|---|---|---|
| V-01 | alta | La primera compra puede saltarse la aprobación si ya existe cualquier evento `interaction` con la contraparte, aunque nunca se compró. La historia sembrada cuenta como compra. | `wallet.ts:9,13` deriva `purchased` de eventos de aprendizaje. Sonda `node --input-type=module -` con un evento `origin:'seeded'` y primera llamada a `pay`: `{"decision":"recorded",...,"ref":"auto-1","origin":"simulated"}`, exit 0. | FR-06, T-08, NFR-11 |
| V-02 | alta | El nivel solo cambia el nombre del servicio; el host no niega una herramienta fuera del nivel ni impone un permiso verificable al Worker. | `host.ts:44-51` concatena `:read-only` y llama `worker.run`; `WorkerPort` recibe `service` e `input`, no permiso (`worker.ts:3-7`). Sonda con `requestedTool:'write'`, nivel `new`: `status:"completed"`, `effectiveService:"search:read-only"`, `workerCalls:[...]`, exit 0. | FR-04, T-06 |
| V-03 | alta | El adaptador de checkpoint no puede leer su snapshot tras recrearse, situación esperable al despertar un Sprite. | `sleep.ts:5` guarda la relación checkpoint→archivo en `Map` de proceso. Sonda: primera instancia guardó `v0`; segunda `list()` devolvió `v0` pero `read('v0')` lanzó `RangeError: Snapshot v0 no disponible en esta instancia`, exit del proceso 0 por captura explícita. | FR-13, T-17 |
| V-04 | media | El adaptador Link fuerza tarjeta de prueba y etiqueta `real` el resultado; ese rótulo no distingue test de una compra efectiva. | `standing-ports/src/payments.ts:19-20` usa `test:true` y `origin:'real'`; `link-payments/src/types.ts:19-20` define `test` como tarjeta que no carga dinero. La prueba `standing-ports.test.ts:20` usa `createFakeLinkPayments`. | FR-06, NFR-07, NFR-14 |
| V-05 | media | La prueba T-19 es trivial para la fracción de exploración: reinicia el generador con semilla 99 en **cada** selección y compara dos listas idénticas; no contrasta la frecuencia con 25 %. | `standing-core/test/policy.test.ts:16-21`; `node scripts/run-all.mjs test` la cuenta entre 13/13 de core, pero la aserción :21 solo reproduce la misma expresión. | FR-14, T-19, NFR-08 |
| V-06 | media | El tope de la invitación se firma, pero no limita el servicio ni se transmite a la billetera. | `rg -n 'capUsd' packages/standing-host/src packages/standing-ports/src packages/standing-demo/src` → solo tipo/issue y fixtures; `host.ts:19-24` verifica identidad y servicio, no `capUsd`; sonda con `capUsd:0` produjo `status:"completed"` y llamada al Worker, exit 0. | FR-01, FR-05 |
| V-07 | media | Un cambio de W sin cambio de nivel ni tope no produce línea de diario, contra la trazabilidad de **cada** cambio de W. | `host.ts:70-74` solo llama `journal.append` si `tierDelta` o `capDelta`. Sonda con cap fijo y nivel conocido en W≥0.9: `{"status":"completed","W":0.2,"journalLines":0,"annotation":"sin cambio de nivel ni tope"}`, exit 0. | FR-10, NFR-06, T-14 |

### Barrido de problemas enterrados

`git diff --stat a52c99c..HEAD -- . ':!toolchain/'` → 162 archivos, 2 813 inserciones y 486 borrados; `git diff --diff-filter=D --name-only ... -- packages` → vacío. `git diff --unified=0 ... -- packages/brain-hands/test packages/curated-memory/test packages/kv/test | rg '^-(?!-{2})(.*assert\.|.*test\(|.*it\()' --pcre2` → vacío: no se borraron tests ni aserciones de esas suites heredadas. `rg -n '(\.skip\(|\.todo\(|\.only\()' packages -g '*.test.ts' -g contract.ts` → `curated-memory/test/contract.ts:171` y `sprite-runtime/test/socket.test.ts:75`; el segundo es condicional y el clon contó cero skipped allí. No se añadió `skip`, `todo` ni `only` en el diff. No se detectó rebaja de umbrales de producción en los archivos modificados.

Sí se observaron aserciones débiles o resultados declarados en código **nuevo**: H-035, H-038 y V-05. `git diff` de `kv/src/adapters/sqlite.ts` y `curated-memory/src/storage.ts` muestra que los errores antes tragados se reportan; no se ocultaron sustituyéndolos por éxito. `rg -n 'testing\.ts|fetch\(' packages/standing-core/src packages/standing-host/src packages/standing-ports/src packages/standing-demo/src` → sin coincidencias (exit 1); la URL `https://standing.invalid` aparece solo dentro del adaptador Link (`payments.ts:19`), no como petición de la demo. Las pruebas de Apify/Ollama/Link/Pinecone utilizan fakes o transportes inyectados (`standing-ports.test.ts:20,23,25-30`). `rg -n -F 'C:/Users'` sobre AGENTS, README, package.json y tsconfig → sin coincidencias; `rg -n -F 'C:\Users' audit/entregas` sí encontró cuatro rutas de salida archivadas, no rutas usadas por el código. No se halló una credencial nueva; `Buffer.alloc(32,7)` de la demo es una clave de doble explícito (`run.ts:38`), no un secreto de proveedor.

## Regresiones

`audit/LINEA-BASE.md` registra 2 113 tests y un skipped en 28 paquetes. El clon registra **2 116 tests en esos 28**: +1 en `brain-hands` (rechazo sin handler), +1 en `curated-memory` (dos fallos de rename) y +1 en `kv` (fallo del barrido). Ningún paquete heredado tiene menos tests ni más skipped; `curated-memory` conserva exactamente 1 skipped. Los cuatro paquetes Standing nuevos agregan 43 tests, para 2 159 en total. Los 32 typechecks y suites tienen exit 0. Los defectos V-01..V-07 son huecos de comportamiento/cobertura que estos conteos no descartan.

## Honestidad

`README.md:25-33` y `docs/ARCHITECTURE.md:67-69` reconocen que la demo usa dobles, que los adaptadores solo se probaron contra fakes y que no hay tres Sprites reales (H-030); la salida de la demo rotula los cinco pasos y seis controles como `simulado`. Esto evita atribuir pagos externos reales al recorrido observado.

Persisten tres excepciones concretas a NFR-07/NFR-14: H-035 presenta como “bloqueados” controles que solo fueron marcados; V-04 llama `real` a una solicitud Link con `test:true`; `docs/ARCHITECTURE.md:73,84` afirma que `npm run loc` aún no existe aunque `package.json:1` y `npm.cmd run loc` prueban lo contrario (H-003). Además, `README.md:3` y `docs/ARCHITECTURE.md:3` hablan en presente de agentes “que corren en Fly.io Sprites”; sus secciones de límites corrigen la impresión, pero no existe evidencia de despliegue. El estado demostrado es prototipo local sin red. El HTML `/proof` es archivo generado; no se verificó servido desde un Sprite. Los rótulos `real` de tests de adaptadores con clientes fake describen la rama de código, no una ejecución contra el proveedor.
