# Verificación independiente — fase 4, quinta vuelta

Verificador: sol. HEAD `772600f` después de fix-F. Leí `docs/standing/SRS.md`, `docs/standing/ADRs.md`, `audit/HALLAZGOS.md`, la línea base y `audit/fase4/verificacion-4.md`. No modifiqué código ni usé red; las sondas usan puertos de memoria. Git advirtió `dubious ownership`, por lo que pasé `-c safe.directory=...` solo en cada comando afectado. La advertencia de acceso a `~/.config/git/ignore` no cambió los exit codes.

## Clon limpio

Desde el worktree real bajo `C:\Users\solan\AppData\Local\Packages\Claude_pzs8sxrjxfjjc\LocalCache\Local\silka\wt\chicken-dinner-faaa81a9\tk-e95b7e10` ejecuté:

```powershell
$repo = (Get-Location).Path
$tmp = Join-Path ([IO.Path]::GetTempPath()) ('standing-verify5-'+[guid]::NewGuid().ToString('N'))
$clean = Join-Path $tmp 'clean'
New-Item -ItemType Directory -Path $tmp | Out-Null
git -c "safe.directory=$($repo.Replace('\','/'))" clone --no-hardlinks --local $repo $clean
git -C $clean -c "safe.directory=$($clean.Replace('\','/'))" rev-parse --short HEAD
git -C $clean -c "safe.directory=$($clean.Replace('\','/'))" status --short
Set-Location $clean
node --version
node scripts/run-all.mjs typecheck
node scripts/run-all.mjs test
node packages/standing-demo/src/run.ts --out (Join-Path $tmp 'out')
node scripts/check-encoding.mjs
```

Clon nuevo `C:\Users\solan\AppData\Local\Temp\standing-verify5-ee98a1aca2f9410f8836d627c0a2026c\clean`: `git clone` **exit 0**, 994 archivos; HEAD `772600f`, `status --short` vacío, **exit 0**. `node --version` → `v24.22.3`, **exit 0**. Typecheck: **32/32 `ok`, exit 0**. Tests: **32/32 `ok`, 2179 tests, 2178 pass, 0 fail, 1 skipped, 0 todo, exit 0**. Demo: **exit 0**, cinco pasos y seis controles `✓`, salida marcada `[simulado]`; produjo `out/proof/index.html` y `proof.json`; control del techo: `pide aprobación: above-ceiling`. Codificación: `751/751 archivos sin BOM ni mojibake`, **exit 0**. No hubo instalación ni descarga.

Desglose de `node scripts/run-all.mjs test`; cada paquete también pasó `typecheck`. Todos tienen `fail=0` y `todo=0`.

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

Reproduje H-058 con un script ES module enviado por stdin a `node --input-type=module -` **en el clon**. Puertos y stores de memoria nuevos: primera compra aprobada, tres eventos positivos para habilitar el pago automático, detector que siempre marca continuidad, y proveedor de aprobaciones cambiado a `pending` antes de la petición anómala. La sonda terminó **exit 0**. Para H-063 ejecuté el test del script, una muestra propia fuera del clon y el chequeo completo.

| Hallazgo | Veredicto | Evidencia |
|---|---|---|
| H-058 | **CERRAR** | `host.ts:49-63` registra la marca y llama `requireApprovalNext` antes de `wallet.pay`; `wallet.ts:8,13-16,21-33` serializa y restaura la exigencia. Sonda: `{"first":"approval","rareTier":"new","rareStatus":"rejected","rarePayment":{"decision":"approval","status":"pending","reason":"continuity-flag requires human approval"},"flagStored":true,"snapshotApprovalRequired":[{"agentId":"host","ownerId":"owner-A"}],"after":"approval","afterReason":"continuity-flag requires human approval","workerRan":false}`. La petición marcada de USD 1 y el pago tras restauración piden aprobación; el servicio no corre con aprobación pendiente. `standing-host` 25/25. FR-08, NFR-11. |
| H-063 | **CERRAR** | `worker.ts:28`, `night.ts:12-13`, `wallet.ts:24-28`, `policy/src/approval.ts` e `index.ts` ya muestran texto correcto. `node --test scripts/check-encoding.test.mjs` → **1/1 pass, exit 0**. Sonda propia: archivo temporal UTF-8 con `terminÃ³`; `node scripts/check-encoding.mjs ..\probe-mojibake.ts` → `FALLA ... mojibake "terminÃ³"`, `0/1`, **exit 1** esperado. Importación de `hasMojibake`: `[true,true,true]` para `terminÃ³`, `consolidaciÃ³n`, `W â†’ 0.2`; `[false,false,false]` para las versiones correctas, **exit 0**. Barrido completo `751/751`, **exit 0**. `scripts/check-encoding.mjs:10,31` excluye lexicalmente `audit/**`, el propio script y su test del chequeo de mojibake; la comprobación de BOM sigue activa. Invocación explícita con `audit/HALLAZGOS.md` y esos dos scripts: `3/3`, **exit 0**. El inventario por defecto sigue omitiendo `toolchain/` (`:17-23`). Hay una evasión por ruta explícita no normalizada, separada como V-01. NFR-05, NFR-07, NFR-14. |

## Nuevos hallazgos

| ID provisional | Severidad | Descripción | Evidencia | Requisito |
|---|---|---|---|---|
| V-01 | media | La exclusión de `audit/**` acepta una ruta explícita que sale de `audit/` mediante `..`; así puede omitirse un archivo corrupto fuera del directorio permitido. El inventario por defecto no usa esa ruta. | `scripts/check-encoding.mjs:28-32` comprueba `normalizedPath.startsWith('audit/')` sin resolver `..`. Con el mismo archivo temporal `probe-mojibake.ts` que dio **exit 1** directo, `node scripts/check-encoding.mjs audit/../../probe-mojibake.ts` → `1/1 archivos sin BOM ni mojibake`, **exit 0**, y `Test-Path audit/../../probe-mojibake.ts` → `True`. | NFR-07, NFR-14; alcance del verificador |

Barrido de enterrados **solo** `a72a1d5..HEAD` (`merge: verificación fase 4, cuarta vuelta`), excluido `toolchain/`: `git diff --stat` → **11 archivos, 106 inserciones, 49 borrados**; `git diff --diff-filter=D --name-only` → vacío; `git diff --check` → **exit 0**. En `packages/` y `scripts/`, `git diff --unified=0` contiene **62 líneas añadidas y 40 retiradas**. Sobre las añadidas, las búsquedas de `test/describe.skip|todo|only`, `fetch(`/URLs, `catch {}` vacío, `C:/Users`, `api.key`/`Bearer`/tokens `sk-` dieron **0 coincidencias**. Las tres aserciones retiradas del test H-058 se reemplazaron por ocho que comprueban la petición marcada, la restauración, el evento y la ausencia de trabajo ante aprobación pendiente; no se relajó un umbral ni se borró un archivo de test. Los cambios de `policy` y textos de host/ports son correcciones de codificación; los dobles de memoria de la prueba siguen identificados como tales. No apareció fetch ni URL real nueva fuera de adaptadores, credenciales, rutas absolutas ni errores nuevos silenciados. El `catch` preexistente de `policy/src/approval.ts` solo cambió un comentario de codificación. La excepción nueva de `check-encoding.mjs` tiene la evasión V-01 aunque el barrido por defecto sea verde.

## Regresiones

La línea base `audit/LINEA-BASE.md` tiene **2113 tests en 28 paquetes heredados**, con **1 skipped** en curated-memory. El clon tiene **2116** en esos paquetes: +1 brain-hands, +1 curated-memory y +1 kv; estas diferencias ya existían en la cuarta verificación. Ningún paquete heredado pierde tests ni aumenta skipped. Los cuatro paquetes Standing aportan **63** tests; total **2179**, el mismo conteo de la cuarta vuelta. El test nuevo de `scripts/check-encoding.test.mjs` se ejecutó aparte y no entra en `run-all` por paquete. `npm.cmd run loc` → **exit 0**: `src=39246`, `test=26816`, total `66062` líneas no vacías. Frente a la cuarta vuelta: **+0 src / +7 test**; este informe añade **0 src / 0 test**.

## Honestidad

`README.md:28-33` y `docs/ARCHITECTURE.md:3,69` declaran el prototipo local, los dobles y la falta de verificación contra servicios externos. El clon acredita ejecución local, no Fly Sprites entre cuentas, Link, Box, Jev, Pinecone, Apify u Ollama reales. El valor `origin:'real'` para la consolidación local (`standing-demo/src/run.ts:125`) se refiere al cálculo en código; no afirma que el checkpoint simulado sea real. Los pagos del demo y `/proof` siguen rotulados `[simulado]`.

Queda una discrepancia documental ya observada en la cuarta vuelta: `docs/ARCHITECTURE.md:19-23` enumera recordar la petición, Worker y Reasoner **antes** de decidir el pago; `standing-host/src/host.ts:61-76` decide el pago antes de recordar y prestar el servicio, como exige el rechazo temprano. La frase «demo de 60 segundos» (`docs/ARCHITECTURE.md:12`) tampoco se midió con cronómetro. Ninguna de esas dos afirmaciones se introdujo en fix-F. H-049 y H-035, ya abiertos en auditorías previas, quedan fuera de los dos veredictos de esta vuelta. No hice correcciones.
