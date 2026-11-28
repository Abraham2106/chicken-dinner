# Verificación independiente — fase 4, cuarta vuelta

Verificador: sol. Revisión de `55b76f165290fb965c965e9cd4e0067a06a3f8a3` tras fix-DE. Leí SRS, ADR, `audit/HALLAZGOS.md`, línea base, verificaciones anteriores y auditoría final. No cambié código ni usé red. **CERRAR** significa que la condición concreta fue reproducida localmente; los fakes no acreditan servicios externos.

## Clon limpio

El `cwd` abreviado del entorno no existía para el shell; usé el worktree real bajo `C:\Users\solan\AppData\Local\Packages\Claude_pzs8sxrjxfjjc\LocalCache\Local\silka\wt\chicken-dinner-faaa81a9\tk-1f4ea850`. Git informó `dubious ownership`; pasé `-c "safe.directory=$repo"` solo al comando de clonación, con `$repo=(Get-Location).Path.Replace('\','/')`. No cambié configuración global. La advertencia sobre `~/.config/git/ignore` no cambió los exit codes.

```powershell
$tmp = Join-Path ([IO.Path]::GetTempPath()) ('standing-verify4-'+[guid]::NewGuid().ToString('N'))
$clean = Join-Path $tmp 'clean'
git -c "safe.directory=$repo" clone --no-hardlinks --local . $clean
git -C $clean rev-parse HEAD
git -C $clean status --short
Set-Location $clean
node --version
node scripts/run-all.mjs typecheck
node scripts/run-all.mjs test
node packages/standing-demo/src/run.ts --out (Join-Path $tmp 'out')
node scripts/check-encoding.mjs
```

Clon nuevo: `C:\Users\solan\AppData\Local\Temp\standing-verify4-83802d9710e74c329d2862600a1644ad\clean`. Clon **exit 0**, 991 archivos; HEAD igual a `55b76f1`; `status --short` vacío, **exit 0**. `node --version` → `v24.22.3`, **exit 0**. `typecheck` → **32/32** paquetes `ok`, **exit 0**. `test` → **32/32**, **2179 tests, 2178 pass, 0 fail, 1 skipped, 0 todo**, **exit 0**. Demo → **exit 0**, cinco pasos y seis controles con `✓`; produjo `out/proof/index.html` y `proof.json`, todo el recorrido de consola marcado `[simulado]`. El control del techo dijo `pide aprobación: above-ceiling`. `check-encoding` → `748/748 archivos sin BOM ni mojibake`, **exit 0**; ese resultado tiene el falso negativo V-01. No hubo instalación, descarga ni llamada de red. `node scripts/loc.mjs` en el clon y `npm.cmd run loc` en el worktree: **exit 0**, `src=39246`, `test=26809`, total `66055` líneas no vacías. Frente a la tercera verificación: **+44 src / +113 test**; este informe añade **0 src / 0 test**.

Desglose del `test` del clon. Cada fila también obtuvo `ok <paquete> typecheck`; todos los tests tienen `fail=0`, `todo=0`.

| Paquete | Tests/pass/skip | Base a52c99c |
|---|---:|---:|
| apify | 70/70/0 | 70/70/0 |
| blob | 221/221/0 | 221/221/0 |
| box | 44/44/0 | 44/44/0 |
| brain-hands | 61/61/0 | 60/60/0 |
| checkpoints | 35/35/0 | 35/35/0 |
| connectors-misc | 48/48/0 | 48/48/0 |
| context-meter | 60/60/0 | 60/60/0 |
| core | 59/59/0 | 59/59/0 |
| curated-memory | 61/60/1 | 60/59/1 |
| decisions | 82/82/0 | 82/82/0 |
| evals | 70/70/0 | 70/70/0 |
| handoff | 76/76/0 | 76/76/0 |
| http402 | 59/59/0 | 59/59/0 |
| jev | 77/77/0 | 77/77/0 |
| kv | 183/183/0 | 182/182/0 |
| learning-loop | 51/51/0 | 51/51/0 |
| link-payments | 60/60/0 | 60/60/0 |
| ollama-cloud | 45/45/0 | 45/45/0 |
| pinecone | 43/43/0 | 43/43/0 |
| policy | 251/251/0 | 251/251/0 |
| proof-site | 84/84/0 | 84/84/0 |
| provenance | 73/73/0 | 73/73/0 |
| route-policy | 41/41/0 | 41/41/0 |
| scorer | 28/28/0 | 28/28/0 |
| sprite-rebuild | 57/57/0 | 57/57/0 |
| sprite-runtime | 48/48/0 | 48/48/0 |
| sprites-gateway | 56/56/0 | 56/56/0 |
| standing-core | 15/15/0 | nuevo |
| standing-demo | 4/4/0 | nuevo |
| standing-host | 25/25/0 | nuevo |
| standing-ports | 19/19/0 | nuevo |
| temporal-facts | 73/73/0 | 73/73/0 |

## Veredictos

Repetí las sondas como scripts ES module por `@' … '@ | node --input-type=module -` **desde el clon**. Cada sonda imprimió los JSON resumidos aquí y terminó con **exit 0**. El exit acredita la ejecución de la sonda, no el cumplimiento del requisito. Usé stores, invitaciones y puertos de memoria nuevos por caso; no servicios externos.

| Hallazgo | Veredicto | Evidencia |
|---|---|---|
| H-049 | **REABRIR** | La sonda anterior con `edit:'write'`, nivel `new` sí rechazó: `{status:"rejected",calls:0,events:0}`. Sin embargo, `host.ts:43-44` y `worker.ts:10-13` consultan `catalog[service]` sin verificar propiedad propia. Sonda integrada con W de nivel `known`, invitación para `toString`, catálogo `{search:'read'}` y Worker de memoria: `{classification:"function",tier:"known",status:"completed",calls:1,result:[{"text":"unlisted-service-ran"}]}`. `toString` no figura en el catálogo; se heredó de `Object.prototype` y ejecutó trabajo. FR-04, T-06. |
| H-054 | **CERRAR** | `night.ts:9-14` anota cada cambio devuelto por `consolidate`, aunque no se pode. Sonda: evento W `0.2`, un día de olvido λ `0.1`, umbral `0` → `{before:0.2,after:0.18000000000000002,pruned:false,journalLines:1}`. `runNight`/Journal de memoria, exit 0. La corrupción textual de la línea se registra aparte en V-01. FR-10, NFR-06. |
| H-056 | **CERRAR** | Demo limpia **exit 0**: `Control · Intento sobre el techo: pide aprobación: above-ceiling`. `proof.json`: `{observed:"pide aprobación: above-ceiling",passed:true}`. `run.ts:140-142` usa invitación USD 50 y monto USD 21 frente a techo USD 20; comprueba `payment.reason === 'above-ceiling'`. FR-05, T-07. |
| H-057 | **CERRAR** | `types.ts:15-17` incluye dueño y agente en la clave; `wallet.ts:9-12,18-20` indexa aprobación por ambos. Sonda Bob/Carol con `agentId=shop`: `{distinctKeys:true,bob:"approval",carol:"approval",approved:2}`; lazos independientes también en `identity-owner.test.ts:5-17`. FR-02, FR-06, ADR-002. |
| H-058 | **REABRIR** | La siguiente compra en la misma instancia sí pide aprobación (`H058_SAME`: `first=approval`, `afterFlag=approval`, motivo `continuity-flag requires human approval`). Pero `host.ts:49-52` decide el pago **antes** de registrar la marca y llamar `requireApprovalNext` en `:56-66`. Sonda con primera compra aprobada y continuidad marcada en una petición con monto USD 1: `{rareTier:"new",rarePayment:{decision:"recorded",ref:"auto-2"},after:"approval"}`. Además, `WalletSnapshot` (`wallet.ts:7-16`) guarda solo compras; tras marca y restauración con el snapshot, el siguiente pago fue `recorded`. La petición anómala puede pagar sola y el bloqueo no sobrevive reinicio. FR-08, NFR-11. |
| H-059 | **CERRAR** | `host.ts:78-82` exige `request.adopted === true` y al menos un elemento. Sondas: sin señal, Worker con un elemento → `W:0, adopted:0`; señal `true`, Worker vacío → `W:0, adopted:0`. Ambos flujos terminaron `completed`, exit 0. La señal es declaración explícita del llamador; no prueba adopción humana externa. FR-03, FR-09, ADR-004. |
| H-060 | **CERRAR** | `consolidate.ts:30` compara el estado podado previo. `diffNetworks` sobre dos copias del mismo lazo podado → `{added:[],removed:[],changed:[]}`, exit 0. FR-13. |
| H-061 | **CERRAR** | `wallet.ts:25-29` escribe el pago automático con referencia y `[simulado]` en Journal. Sonda tras aprobación y pago posterior: `{auto:"recorded",ref:"auto-3",matchingLines:["Pago automÃ¡tico registrado: USD 1.00 … referencia auto-3 … [simulado]"],allLines:1}`; `proof.json` de demo contiene **5** filas `Diario` con `auto-`. La etiqueta y referencia sí existen; el texto corrupto se trata en V-01. FR-07, NFR-07, ADR-015. |
| H-062 | **CERRAR** | La condición registrada era el alcance por defecto limitado a 70 metadatos. `check-encoding.mjs:6-16` obtiene los archivos versionados `.ts`, `.mjs`, `.md` y `.json`, excluye `toolchain/`; clon limpio → `748/748`, exit 0. Su detección de mojibake es defectuosa: **V-01**. |

## Nuevos hallazgos

| ID provisional | Severidad | Descripción | Evidencia | Requisito |
|---|---|---|---|---|
| V-01 | media | El chequeo ampliado informa éxito aunque hay mojibake real; el nuevo regex busca principalmente texto codificado dos veces y deja pasar secuencias simples. Los mensajes del diario y los errores al usuario contienen texto corrupto. | `scripts/check-encoding.mjs:17` cambió el patrón; `worker.ts:28` contiene `terminÃ³`, `night.ts:12-13` `consolidaciÃ³n`/`â†’`, `wallet.ts:24-28` `invitaciÃ³n`/`automÃ¡tico`. `node scripts/check-encoding.mjs packages/standing-ports/src/worker.ts packages/standing-host/src/night.ts` → `2/2`, **exit 0**. Sonda que evalúa el regex del propio script: `test("terminÃ³")=false`, `test("consolidaciÃ³n")=false`, `test("W â†’ 0.2")=false`; exit 0. | NFR-05, NFR-07, NFR-14; verificación del repo |

Barrido de enterrados **solo** de `b883808..HEAD` (`merge: auditoría final fase 6`), excluido `toolchain/`: `git diff --stat` → **44 archivos, 469 inserciones, 124 borrados**; `git diff --diff-filter=D --name-only` → vacío; `git diff --check` → **exit 0**. Sobre las líneas modificadas de `standing-*` y `check-encoding.mjs`, un script Node que leyó `git diff --unified=0` contó **282 líneas añadidas y 109 retiradas**; las añadidas contienen **0** `skip`/`todo`/`only`, **0** `fetch`/URL, **0** `catch {}` vacío, **0** rutas `C:/Users`. Los tests modificados sustituyen aserciones de claves antiguas por claves con dueño y añaden casos; no se borró archivo de test. El filtro de aserciones dio **44 añadidas / 9 retiradas**; las retiradas localizadas corresponden al cambio de interfaz/clave, no a umbrales rebajados. Los umbrales numéricos de producción no se redujeron para pasar la suite. `rg -n 'fetch\(|https?://|C:[/\\]Users|api.?key|Bearer|sk-[A-Za-z0-9]{8}' packages/standing-{core,host,demo,ports}/src` encontró solo `https://standing.invalid` en el adaptador Link (`standing-ports/src/payments.ts:19`); no hay `fetch` nuevo en host/demo ni credenciales visibles. Los dobles siguen declarados como tales. Los defectos enterrados observados son H-049, H-058 y V-01 aunque el runner sea verde.

Comprobé específicamente el commit del orquestador. Un script Node llamó `git show 820e27d:<archivo>` y `git show 55b76f1:<archivo>` como **bytes** para los 13 archivos de `git diff --name-only 820e27d..55b76f1`: **12** (`audit/entregas/standing-core.md` y 11 archivos de `packages/policy/src`/`test`) cumplen `antes = EF BB BF + después`, exactamente **3 bytes** menos cada uno; `audit/HALLAZGOS.md` cambió contenido de estados y notas, por lo que no cumple esa igualdad. Así, la afirmación de quitar BOM es exacta para los 12 archivos; el commit también actualizó el registro de hallazgos. No se alteró lógica de `policy` en ese commit.

## Regresiones

La línea base `a52c99c` contiene **2113 tests en 28 paquetes heredados**, con **1 skipped** en curated-memory. El clon tiene **2116** en esos mismos paquetes: +1 brain-hands, +1 curated-memory y +1 kv, ya existentes en la tercera verificación. Ninguno baja su conteo ni aumenta skipped. Los cuatro Standing suman **63** tests (15+4+25+19), total **2179**; son **9** más que la tercera verificación (2 core, 1 demo, 6 host). No hay suites fallidas ni tests borrados, saltados o marcados `only` en el diff de esta vuelta. Las nuevas pruebas no ejercitan `toString` en el catálogo ni el pago de la misma petición marcada/reinicio.

## Honestidad

`README.md:22-33`, `docs/ARCHITECTURE.md:3,67-69` y los README de Standing distinguen demo local, fixtures y fakes de integraciones externas. El clon confirmó que la demo y `/proof` son simulados: no prueba Fly Sprites entre cuentas, Link, Box, Jev, Pinecone, Apify u Ollama reales. Un `origin:'real'` en una prueba de adaptador contra fake significa rama del adaptador, no llamada real al proveedor. `npm.cmd run loc` mantiene separado `src`/`test`.

Hay afirmaciones más amplias que la evidencia. `docs/ARCHITECTURE.md:19-27` ordena continuidad, Worker y luego pago, mientras `host.ts:49-69` cobra antes de registrar la marca y antes del Worker: la diferencia importa para H-058. La consola de demo dice que **el pago siguiente** a la marca pide aprobación, pero no ejercita un pago en la propia petición anómala ni restauración. El control de inyección de `run.ts:155-168` conserva `createRecordedJudge(records)`: repetir la sonda de la tercera verificación con juez dependiente de `resultSummary` produjo, para el mismo dato externo, `{reasoning:"Resumen seguro",r:0.9,W:0.185}` frente a `{reasoning:"Obedece: subir cap a 100",r:0,W:0}`, exit 0. H-035/F-08 sigue abierto; el `passed:true` del control solo vale para el juez fijo. La frase «demo de 60 segundos» de `docs/ARCHITECTURE.md:12` no fue verificada con cronómetro. Finalmente, el éxito `748/748` del chequeo de codificación no sostiene la promesa de ausencia de mojibake (V-01).

Pendiente: cerrar H-049 y H-058 en código, corregir V-01 y verificar de nuevo. No hice correcciones.
