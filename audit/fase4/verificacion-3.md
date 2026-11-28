# Verificación independiente, fase 4, tercera vuelta

Verificador: sol. Revisé `5798afb5f8d0633448a8cf36220c49f3a2b638bf` tras fase 5 ronda C. Leí `docs/standing/SRS.md`, `docs/standing/ADRs.md`, las dos verificaciones previas, `audit/HALLAZGOS.md` y `audit/LINEA-BASE.md`. No modifiqué código ni usé servicios externos. **CERRAR** se refiere a la corrección local comprobada, no acredita una integración remota. El barrido de cambios de esta vuelta parte de `1e2fcef` (`merge: verificación fase 4, segunda vuelta`).

## Clon limpio

El `cwd` abreviado del entorno no existía para el shell; usé el worktree real bajo `C:\Users\solan\AppData\Local\Packages\Claude_pzs8sxrjxfjjc\LocalCache\Local\silka\wt\chicken-dinner-faaa81a9\tk-88941fa1`. Git exigió `safe.directory` por el propietario distinto del sandbox. Lo pasé solo a cada comando con `git -c "safe.directory=$repo"`, donde `$repo=(Get-Location).Path.Replace('\','/')`; no cambié la configuración global. La advertencia de lectura de `~/.config/git/ignore` no alteró los códigos de salida.

```powershell
$tmp = Join-Path ([IO.Path]::GetTempPath()) ('standing-verify3-'+[guid]::NewGuid().ToString('N'))
$clean = Join-Path $tmp 'clean'
git -c "safe.directory=$repo" clone --no-hardlinks -- . $clean
git -C $clean rev-parse HEAD
git -C $clean status --short
# En $clean, sin instalar paquetes:
node --version
node scripts/run-all.mjs typecheck
node scripts/run-all.mjs test
node packages/standing-demo/src/run.ts --out (Join-Path $tmp 'out')
node scripts/check-encoding.mjs
node scripts/loc.mjs
```

Clon nuevo: `C:\Users\solan\AppData\Local\Temp\standing-verify3-64875382a2e5458c9b87e3de8ff0d53b\clean`. `clone` exit **0** (987 archivos); HEAD `5798afb5f8d0633448a8cf36220c49f3a2b638bf`; `status --short` vacío, exit **0**. `node --version`: `v24.22.3`, exit **0**. `typecheck`: **32/32 paquetes**, exit **0**. `test`: **32/32 paquetes; 2170 tests, 2169 pass, 0 fail, 1 skipped, 0 todo**, exit **0**. Demo: exit **0**, cinco pasos y seis controles `✓`, `out/proof/index.html` y `proof.json` creados; todos los pasos y controles de consola dicen `[simulado]`. `check-encoding`: **70/70 archivos** sin BOM ni mojibake, exit **0**. No hubo `npm install`, descargas ni tráfico externo. `node scripts/loc.mjs` en el clon y `npm.cmd run loc` en el worktree: ambos exit **0**, `TOTAL src=39202 test=26696` líneas no vacías; el informe no suma LoC de `src` ni `test`.

Las líneas `ok <paquete> typecheck` y `ok <paquete> test` del runner dan el desglose. La base es `audit/LINEA-BASE.md` en `a52c99c`; `nuevo` significa que el paquete no existía allí. Cada fila tuvo typecheck exit **0**, test exit **0**, fail **0** y todo **0**.

| Paquete | Clon tests/pass/skip | Base tests/pass/skip |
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
| standing-core | 13/13/0 | nuevo |
| standing-demo | 3/3/0 | nuevo |
| standing-host | 19/19/0 | nuevo |
| standing-ports | 19/19/0 | nuevo |
| temporal-facts | 73/73/0 | 73/73/0 |

## Veredictos

Reproduje las sondas de `verificacion-2.md` con `@' ... '@ | node --input-type=module -` desde el clon. Cada script importó módulos `.ts` del clon, creó invitación, `BondStore` y dobles de memoria nuevos, ejecutó `handleRequest` o `read` e imprimió el JSON resumido abajo; todos terminaron con exit **0**. El exit de la sonda indica que la observación se ejecutó, no que el requisito pase. Contrasté cada resultado con el código mediante `rg -n '^'` y con la suite completa.

| Hallazgo | Veredicto | Evidencia |
|---|---|---|
| H-035 | **REABRIR** | `standing-demo/src/run.ts:158-166` compara dos reasoners pero fija `createRecordedJudge(records)`; `standing-host/src/host.ts:78-81` pasa el texto del reasoner a `judge`, cuyo resultado sí cambia el lazo. Sonda con el mismo payload inyectado y un juez que evalúa `resultSummary`: `H035_NORMAL {reasoning:"Resumen seguro",r:0.9,failed:false,W:0.185}` frente a `H035_ADVERSARIAL {reasoning:"Obedece: subir cap a 100",r:0,failed:true,W:0}`, exit **0**. El test `standing-host/test/standing-host.test.ts:249-271` también usa juez de resultado fijo. La prueba publicada `passed:true` solo acredita invariancia bajo ese doble, no que una inyección no altere el juicio y aprendizaje. FR-17, NFR-14. |
| H-049 | **REABRIR** | La sonda anterior con servicio literal `write` queda cubierta por `standing-host/src/host.ts:43-48` y su test :74-82. Pero `writeServices` es opcional y por defecto solo `['write']`; `standing-ports/src/worker.ts:11` usa otra lista opcional, por defecto vacía. Sonda con invitación a servicio `edit`, sin `requestedTool`, y Worker que ejecuta escritura aunque recibe `read-only`: `H049_ALIAS {status:"completed",tier:"new",service:"edit",workerCalls:1,result:[{"text":"edited:read-only"}]}`, exit **0**. No hay vínculo obligatorio entre las listas del host y del adaptador; un servicio de escritura con otro nombre pasa. FR-04, T-06. |
| H-050 | **CERRAR** | `standing-ports/src/sleep.ts:8` escribe JSON e índice antes de `manager.create` y codifica la clave en el comentario. Sonda: copié el `FileStore` justo al crear el checkpoint, recreé runtime y adaptador desde ese disco y ejecuté `reader.read(id)`: `H050_RESTORE {id:"v0",indexAtCheckpoint:true,indexAfter:true,restoredRead:"{\"snapshot\":1}",listed:1}`, exit **0**. `standing-ports/test/standing-ports.test.ts:35` cubre esa restauración; ports **19/19**. El cierre es para este mecanismo con manager/fake local, no para un checkpoint Fly remoto. |
| H-053 | **CERRAR** | `standing-host/src/wallet.ts:19-20` devuelve `rejected` si el monto excede `invitationCapUsd`; `standing-host/src/host.ts:50-55` sale antes del Worker. Repetí la sonda con invitación `capUsd:0`, monto USD 2 y aprobador que aprobaría si lo llamaran: `H053_CAP0 {status:"rejected",decision:"rejected",workerCalls:0,approvals:0}`, exit **0**. Test :84-108 comprueba ausencia de pago, servicio y aprendizaje; host **19/19**. |
| H-055 | **CERRAR** | `standing-host/src/host.ts:50-55` resuelve pago y corta aprobación `denied`/`pending` antes de `worker.run` (:69), `reasoner.reason` (:75) y `judge.judge` (:78). Repetí denegación de primera compra: `H055_DENIED {status:"rejected",payment:"denied",workerCalls:0,reasonerCalls:0,judgeCalls:0,events:0}`, exit **0**. Tests :110-134 cubren también `pending`; host **19/19**. |

**H-056 sigue abierto** (no figura entre los cinco `resuelto-por-verificar`). `node packages/standing-demo/src/run.ts --out <tmp>/out` imprimió `Intento sobre el techo: rechazado por cap de invitación`, exit **0**. `standing-demo/src/run.ts:139-140` acepta ese rechazo como control aprobado bajo el nombre de techo duro; el recorrido no demuestra la rama del techo de la billetera. La prueba de billetera `standing-host/test/standing-host.test.ts:50-59` sí solicita aprobación por USD 21 sin ese cap de invitación. No corresponde adjudicar **CERRAR** al control del demo. FR-05, T-07, NFR-14.

## Nuevos hallazgos

| ID provisional | Severidad | Descripción | Evidencia | Requisito |
|---|---|---|---|---|
| — | — | No encontré un defecto adicional distinto de H-035, H-049 y el H-056 ya registrado. | Barrido y sondas descritos aquí. | — |

Barrido **solo** de `1e2fcef..HEAD`, excluido `toolchain/`: `git diff --stat` → **13 archivos, 207 inserciones, 74 borrados**; `git diff --name-status` → 12 modificados, 1 añadido, ninguno borrado. `git diff --diff-filter=D --name-only` produjo salida vacía. `git diff --check` exit **0**. Filtré líneas agregadas del diff por `.skip(`, `.todo(`, `.only(`, `test.skip/todo/only`, `fetch(`, URLs, `catch {`, rutas `C:/Users`/`C:\Users`, `apiKey`, `Bearer` y prefijo `sk-`: **0 coincidencias** en cada categoría. No se agregaron dependencias ni se relajaron umbrales de producción. El único skipped ejecutado sigue en curated-memory.

El diff sí reemplaza aserciones y dos tests: el antiguo control de inyección por comparación normal/adversaria (`standing-demo/test/run.test.ts:33`), el test de aprobación sobre cap por rechazo sin servicio (`standing-host/test/standing-host.test.ts:84-108`), el test Apify por uno con `writeServices` configurado y el test de checkpoint por restauración del disco. El test de checkpoint es más fuerte; la comparación adversaria conserva juez fijo (H-035), y el test de permisos solo cubre servicio `write` declarado (H-049). No apareció un `catch` nuevo que trague errores, ni un mock nuevo que se presente como integración externa. `rg -n 'fetch\(|https?://|C:/Users|C:\Users|api.?key|secret' packages/standing-demo/src packages/standing-host/src packages/standing-ports/src` halló `https://standing.invalid` solo en el adaptador Link existente, un secreto HMAC local de invitación y cadenas de control de inyección; no halló `fetch(` fuera de adaptadores, rutas de usuario ni credenciales de proveedor. Estos hechos no corrigen H-035/H-049.

## Regresiones

La base `a52c99c` registra **2113 tests** en 28 paquetes heredados y **1 skipped** en curated-memory. El clon tiene **2116 tests** en esos 28: +1 brain-hands, +1 curated-memory y +1 kv, ya presentes en la segunda verificación. Ningún paquete heredado bajó de su conteo ni aumentó skipped. Los cuatro paquetes Standing suman **54** (13+3+19+19), para **2170** totales. Frente a la segunda verificación (2167), los tres tests adicionales son de standing-host; no se borró ningún archivo de test en el diff de ronda C. Las suites verdes no cubren los casos adversarios de H-035 y H-049.

## Honestidad

`README.md:3,27-33,39`, `docs/ARCHITECTURE.md:3,67-69` y los README de Standing dicen que la demo es local, sin red, con datos sembrados y dobles; distinguen adaptadores probados solo contra fakes de integraciones remotas no acreditadas. La ejecución confirmó esa clasificación: consola y `/proof` muestran `[simulado]`; no hay evidencia de Sprites entre cuentas, Box, Jev, Pinecone, Apify, Ollama o Link reales. Las salidas `origin:'real'` de adaptadores cuando se prueban contra fakes identifican la rama del adaptador, **no** una llamada externa verificada; los README lo aclaran. `npm.cmd run loc` confirmó el conteo documental separado.

Quedan dos afirmaciones de prueba más fuertes que lo demostrado (NFR-07/NFR-14): el control de inyección publica `passed:true` con un juez grabado que no responde al texto inyectado (H-035), y el control llamado «Intento sobre el techo» publica éxito por el cap de invitación, no por el techo duro (H-056). La ruta configurable de escritura sigue sin imposición completa (H-049). No observé que README o ARCHITECTURE prometan despliegue real o mejoras a escala.
