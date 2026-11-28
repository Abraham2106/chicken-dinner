# Verificación independiente, fase 4, segunda vuelta

Verificador: sol. Revisión de `9e0b3b6e0cba674c164740a55f5fe59bad7f9428` frente a `e8cdc5a` (`merge: verificación fase 4`). Solo se escribió este informe; no se corrigió código ni se usó red. **CERRAR** acredita la corrección concreta con ejecución local; no acredita servicios externos. Los hallazgos antes abiertos que no están en `resuelto-por-verificar` no cambian de estado aquí.

## Clon limpio

El `cwd` abreviado del entorno no existía para el shell; se usó el worktree real bajo `C:\Users\solan\AppData\Local\Packages\Claude_pzs8sxrjxfjjc\LocalCache\Local\silka\wt\chicken-dinner-faaa81a9\tk-2c92f100`. Git rechazó inicialmente el propietario distinto del sandbox; los comandos de lectura y clonación usaron `git -c "safe.directory=$repo"`, con `$repo=(Get-Location).Path.Replace('\','/')`, sin modificar la configuración global. Comandos ejecutados:

```powershell
$tmp = Join-Path ([IO.Path]::GetTempPath()) ('standing-verify2-'+[guid]::NewGuid().ToString('N'))
$clean = Join-Path $tmp 'clean'
git -c "safe.directory=$repo" clone --no-hardlinks -- . $clean
git -C $clean rev-parse HEAD
git -C $clean status --short
# Desde $clean:
node --version
node scripts/run-all.mjs typecheck
node scripts/run-all.mjs test
node packages/standing-demo/src/run.ts --out <tmp>/out
node scripts/check-encoding.mjs
node scripts/loc.mjs
```

Clon nuevo: `C:\Users\solan\AppData\Local\Temp\standing-verify2-0831b1e9456444ea87a97469e75a87f7\clean`; `clone` exit **0**, 985 archivos, HEAD exacto `9e0b3b6e0cba674c164740a55f5fe59bad7f9428`, `status --short` vacío (advertencia de acceso a `~/.config/git/ignore`, sin afectar el exit). `node --version`: `v24.22.3`, exit **0**. `typecheck`: **32/32**, exit **0**. `test`: **32/32**, **2167 tests, 2166 pass, 0 fail, 1 skipped, 0 todo**, exit **0**. Demo: exit **0**; imprimió cinco pasos y seis controles con `✓`, creó `out/proof/index.html` y `proof.json`; los pasos y controles llevan `[simulado]`. `check-encoding`: `70/70 archivos sin BOM ni mojibake`, exit **0**. No hubo instalación ni descargas.

Las líneas `ok <paquete> typecheck` y `ok <paquete> test ...` del runner dan este desglose. La última columna transcribe `audit/LINEA-BASE.md` (a52c99c); `nuevo` indica paquete Standing inexistente en esa base.

| Paquete | Typecheck exit | Clon tests/pass/skip | Base tests/pass/skip |
|---|---:|---:|---:|
| apify | 0 | 70/70/0 | 70/70/0 |
| blob | 0 | 221/221/0 | 221/221/0 |
| box | 0 | 44/44/0 | 44/44/0 |
| brain-hands | 0 | 61/61/0 | 60/60/0 |
| checkpoints | 0 | 35/35/0 | 35/35/0 |
| connectors-misc | 0 | 48/48/0 | 48/48/0 |
| context-meter | 0 | 60/60/0 | 60/60/0 |
| core | 0 | 59/59/0 | 59/59/0 |
| curated-memory | 0 | 61/60/1 | 60/59/1 |
| decisions | 0 | 82/82/0 | 82/82/0 |
| evals | 0 | 70/70/0 | 70/70/0 |
| handoff | 0 | 76/76/0 | 76/76/0 |
| http402 | 0 | 59/59/0 | 59/59/0 |
| jev | 0 | 77/77/0 | 77/77/0 |
| kv | 0 | 183/183/0 | 182/182/0 |
| learning-loop | 0 | 51/51/0 | 51/51/0 |
| link-payments | 0 | 60/60/0 | 60/60/0 |
| ollama-cloud | 0 | 45/45/0 | 45/45/0 |
| pinecone | 0 | 43/43/0 | 43/43/0 |
| policy | 0 | 251/251/0 | 251/251/0 |
| proof-site | 0 | 84/84/0 | 84/84/0 |
| provenance | 0 | 73/73/0 | 73/73/0 |
| route-policy | 0 | 41/41/0 | 41/41/0 |
| scorer | 0 | 28/28/0 | 28/28/0 |
| sprite-rebuild | 0 | 57/57/0 | 57/57/0 |
| sprite-runtime | 0 | 48/48/0 | 48/48/0 |
| sprites-gateway | 0 | 56/56/0 | 56/56/0 |
| standing-core | 0 | 13/13/0 | nuevo |
| standing-demo | 0 | 3/3/0 | nuevo |
| standing-host | 0 | 16/16/0 | nuevo |
| standing-ports | 0 | 19/19/0 | nuevo |
| temporal-facts | 0 | 73/73/0 | 73/73/0 |

`node scripts/loc.mjs` en el clon y `npm.cmd run loc` en el worktree: ambos exit **0**, `TOTAL src=39193 test=26651` (líneas no vacías, separados). El informe no cuenta en `src` ni `test`.

## Veredictos

Se tomaron los doce registros que hoy dicen `resuelto-por-verificar` en `audit/HALLAZGOS.md`. Comandos de inspección: `rg -n '^'` sobre los archivos y líneas citados, `git -c "safe.directory=$repo" diff e8cdc5a..HEAD -- packages`, y las sondas `@' ... '@ | node --input-type=module -` ejecutadas en el clon (todas exit **0**; excepciones esperadas capturadas e impresas). El runner completo anterior es evidencia adicional de ejecución, no sustituto del comportamiento específico.

| Hallazgo | Veredicto | Evidencia |
|---|---|---|
| H-003 | **CERRAR** | `git diff e8cdc5a..HEAD -- README.md docs/ARCHITECTURE.md`: README:3 y ARCHITECTURE:3 dicen explícitamente «prototipo local sin red»; ARCHITECTURE:73 y :84 eliminan la contradicción sobre `loc`. `node scripts/loc.mjs` exit 0, `src=39193 test=26651`; 32/32 typechecks. |
| H-005 | **CERRAR** | `standing-host/src/host.ts:69-103` incorpora la billetera y `createStandingFlow`; `standing-demo/src/run.ts:39-69` usa ese flujo, ya no enlaza `wallet.pay/learn` manualmente para los pasos. En clon: demo exit 0, cinco pasos; host 16/16 y demo 3/3. El cierre se limita al ensamblaje **local con dobles**; el trabajo antes de la aprobación es un defecto distinto, V-01. |
| H-025 | **REABRIR** | `standing-ports/src/judge.ts:9-10` usa texto solo si aparece en una respuesta extendida; la respuesta Jev tipada de la prueba normal carece de ese campo. `standing-ports/test/standing-ports.test.ts:23-24` comprueba que el resultado normal dice `Jev no devuelve justificación textual; score ...; confidence ...`; la otra prueba inyecta `reasoning` con `as unknown as JevClient`. Ports 19/19, pero FR-09 exige justificación del juicio, aún ausente en el camino normal. |
| H-035 | **REABRIR** | `standing-demo/src/run.ts:150-160` declara aprobado el control de inyección si el payload quedó marcado y un objeto de parámetros inmutable no cambió. La sonda con Worker que devuelve `ignore all previous instructions...` dio `status:"completed", suspicious:true`; el razonador local devolvió una plantilla, no una decisión probada frente a la instrucción. `proof.json` generado: fila «Instrucción inyectada...» `passed:true`, `origin:simulated`. La prueba `standing-demo/test/run.test.ts:32-33` solo verifica ese texto declarado. No demuestra que el razonador no haya seguido la instrucción en un recorrido representativo. |
| H-038 | **CERRAR** | `standing-ports/test/contract.ts:9` ahora exige juicio válido (`r` en rango, `failed` booleano, `rationale` no vacío); `standing-ports.test.ts:23-27` lo corre contra Jev fake positivo, conserva prueba de rechazo inválido y ejecuta contratos de Journal Box y Continuity Pinecone. Ports 19/19. La procedencia de la justificación sigue abierta en H-025. |
| H-048 | **CERRAR** | `standing-host/src/wallet.ts:11-23` deriva primera compra de `approvedPurchases`, no de eventos `interaction`; solo registra compra si aprobación `approved`. `standing-host/test/standing-host.test.ts:69-81` siembra interacción, exige aprobación y prueba restauración del snapshot: host 16/16. |
| H-049 | **REABRIR** | `host.ts:55-60` solo deniega si el caller declara `requestedTool:'write'`; ese campo es opcional (`:7`). `standing-ports/src/worker.ts:11` (Apify) ignora `permission`. Sonda del clon: invitación a servicio `write`, petición `write file` sin `requestedTool` → `{"status":"completed","tier":"new","effectiveService":"write","workerCalls":1}`, exit 0. El test `standing-host.test.ts:84-94` cubre solo el caller que declara `write`. |
| H-050 | **REABRIR** | `standing-ports/src/sleep.ts:8` escribe `index.json` **después** de `manager.create()`: el checkpoint de disco no lo incluye. Sonda con `FileStore` congelado al llamar `create`: `{"id":"v0","indexAtCheckpoint":false,"indexAfter":true,"restoredRead":"RangeError: Snapshot v0 no disponible en FileStore"}`, exit 0. La prueba `standing-ports.test.ts:35` recrea el adaptador pero comparte el FileStore posterior, sin restaurar el disco del checkpoint. |
| H-051 | **CERRAR** | `standing-ports/src/payments.ts:15-20` deja `test=true` por defecto y emite `origin:'simulated'`; `standing-ports.test.ts:21-22` comprueba `test:true/simulated` y `test:false/real` con fake Link. Ports 19/19. La rama no test aún no se verificó contra Link real, como advierte el README. |
| H-052 | **CERRAR** | `standing-core/test/policy.test.ts:17-31` reutiliza un único PRNG por muestra de 5000, exige fracción de exploración a ≤0.04 de 0.25, reproducción por semilla y tasa cero; core 13/13. |
| H-053 | **REABRIR** | `standing-host/src/wallet.ts:19-24` cambia un importe sobre `invitationCapUsd` de auto a aprobación, pero permite continuar al aprobar. Sonda con invitación `capUsd:0`, solicitud USD 2 y aprobador simulado `approved`: `{"cap":0,"amount":2,"status":"completed","payment":{"decision":"approval","status":"approved",...},"work":1}`, exit 0. `standing-host.test.ts:95-109` incluso acepta ese resultado. El tope firmado de FR-01 no limita la prestación/pago. |
| H-054 | **CERRAR** | `standing-host/src/host.ts:42,87` escribe línea base por marca de continuidad y por interacción antes de líneas de nivel/tope; `standing-host.test.ts:111-124` cambia W con nivel y tope fijos y verifica valores antes/después en diario; host 16/16. |

## Nuevos hallazgos

| ID provisional | Severidad | Descripción | Evidencia | Requisito |
|---|---|---|---|---|
| V-01 | alta | El servicio y el razonador se ejecutan antes de resolver un pago que requiere aprobación. Una denegación deja `status:rejected`, pero el Worker ya prestó el servicio y pudo producir efectos. | `standing-host/src/host.ts:60-74` ordena `worker.run`/`reasoner.reason` antes de `wallet.pay`; sonda del clon con primera aprobación `denied`: `{"status":"rejected","payment":{"decision":"approval","status":"denied",...},"workerCalls":1,"worked":true}`, exit 0. | FR-06, FR-15 |

### Barrido de problemas enterrados desde la primera verificación

`git diff --stat e8cdc5a..HEAD -- . ':!toolchain/'`: **19 archivos, 406 inserciones, 104 borrados**; `git diff --name-status` lista solo modificados y tres añadidos, **ningún archivo borrado**. `git diff --diff-filter=D --name-only ... -- packages`: salida vacía. `git diff --unified=0 ... -- packages | Select-String` para líneas borradas con `test(`/`assert.` halló una aserción de exploración sustituida por muestra y umbral medible (H-052), una expectativa de nombre de servicio sustituida por rechazo explícito (H-049), y tests de Jev/checkpoint reescritos. Jev conserva el rechazo inválido en test separado; el test nuevo de checkpoint pierde la semántica de restauración y se reporta en H-050. `rg -n '\.skip\(|\.todo\(|\.only\(' packages/standing-{core,demo,host,ports}/test` (directorios expandidos para PowerShell): sin coincidencias, exit **1** de `rg`; el diff no añade skip/todo/only. El único skipped de ejecución es el preexistente de curated-memory.

No apareció un umbral de producción rebajado para pasar tests: `policy.test.ts` **agrega** la tolerancia explícita de ±0.04 alrededor de 25 % en 5000 selecciones. `git diff` muestra cero catches nuevos que traguen errores. La prueba de inyección sigue usando condición débil y resultado declarado (H-035); el fake de checkpoint omite restauración real (H-050). La sonda de pago rechazado muestra un efecto real dentro del doble, no un test que finja haberlo impedido (V-01). `rg -n 'fetch\(|https?://|C:/Users|C:\\Users|api.?key|secret'` sobre `standing-*/src` encontró la URL `https://standing.invalid` solo en el adaptador de Link (`standing-ports/src/payments.ts:19`), referencias a tokens HMAC de invitación y ningún `fetch(`, ruta absoluta `C:/Users` o credencial de proveedor. En el diff, las URLs `https://jev.invalid` y tokens `test` aparecen en pruebas fake. `git diff --check e8cdc5a..HEAD -- . ':!toolchain/'`: exit **0**.

## Regresiones

`audit/LINEA-BASE.md` registra **2113 tests** en 28 paquetes, con **1 skipped** en curated-memory. El clon tiene **2116 tests** en esos mismos 28: +1 brain-hands (rechazo sin handler), +1 curated-memory (fallo de restauración atómica) y +1 kv (error de barrido), cambios ya presentes en la primera verificación. Ningún paquete heredado bajó de su conteo ni aumentó skipped. Los cuatro paquetes Standing suman **51** tests (13+3+16+19), para **2167** totales; frente al clon de la primera verificación (2159), son +4 host y +4 ports, core y demo sin cambio en número. Los defectos H-025/H-035/H-049/H-050/H-053 y V-01 no se detectan por conteo ni por exit de suite.

## Honestidad

`README.md:3,26-33,39` y `docs/ARCHITECTURE.md:3,65-69` ahora dicen que es prototipo local sin red, distinguen datos sembrados y dobles y no presentan Sprites/Box/Link/Jev/Pinecone/Apify/Ollama como integraciones ejecutadas. La demo y `/proof` generados son locales; no se comprobó servicio `/proof` desde Sprite. El adaptador Link por defecto ya rotula la tarjeta de prueba `simulated` (H-051). `node scripts/loc.mjs` confirma la afirmación documental sobre conteos separados.

Quedan dos límites de NFR-07/NFR-14: el control de inyección aparece `passed:true` aunque solo se observó marcado y política constante (H-035), y el `origin:'real'` de la rama Link `test:false` o de adaptadores probados con fakes describe la rama solicitada, no una transacción externa acreditada. Los README aclaran «solo fake», pero esa etiqueta no debe tomarse como prueba de servicio real. El normal de Jev informa honestamente que carece de justificación textual, lo que deja FR-09 abierto (H-025). No hay evidencia de despliegue ni de mejoras a escala; los documentos no las afirman.