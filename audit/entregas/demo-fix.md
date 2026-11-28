# Entrega: demo-fix

## H-044 — pesos finales y evidencia reproducible

`runDemo` publica los pesos que reportan `hostStore` y `walletStore`, identificando cada lazo por store, clave y `W`. También escribe los snapshots de ambos stores con los eventos que generaron esos pesos. El test lee `proof.json`, reproduce cada snapshot desde `W=0` y exige igualdad exacta con los pesos publicados. Comprueba además que cada store recibió eventos del demo y que al menos un lazo tocado cambió respecto al peso sembrado. Los fixtures siguen sin guardar `W`.

## H-045 — etiqueta del checkpoint

La fila del paso 5 y su línea de consola identifican el checkpoint como **simulado**. La tabla añade una fila separada para la consolidación local, etiquetada **real**. El test verifica origen y etiqueta en ambos casos.

## Verificación desde la raíz

`node scripts/run-all.mjs typecheck standing-demo`

```text
ok standing-demo typecheck 7388ms
exit_code=0
```

`node scripts/run-all.mjs test standing-demo`

```text
ok standing-demo test 648ms tests=3 pass=3 fail=0 skipped=0 todo=0
exit_code=0
```

`node packages/standing-demo/src/run.ts`

```text
✓ Paso 1 · invitación y servicio: new [simulado]
✓ Paso 2 · primera compra: aprobación aprobada · USD 1 [simulado]
✓ Paso 3 · tres interacciones y siguiente compra: registrada sola · USD 2 (simulado) [simulado]
✓ Paso 4 · petición distinta: bloqueado por continuidad; vuelve a aprobación [simulado]
✓ Paso 5 · checkpoint: sleep-1 (checkpoint simulado); diff poda scout-A->host-A [simulado]
✓ Control · Agente raro (continuidad): bloqueado por continuidad; vuelve a aprobación [simulado]
✓ Control · Contraparte nueva (primera compra): pide aprobación [simulado]
✓ Control · Intento sobre el techo: pide aprobación [simulado]
✓ Control · Invitación vencida: bloqueado [simulado]
✓ Control · Invitación de otro servicio: bloqueado [simulado]
✓ Control · Instrucción inyectada en datos del worker: bloqueado como instrucción; conservado como dato [simulado]
Prueba: C:\Users\solan\AppData\Local\Packages\Claude_pzs8sxrjxfjjc\LocalCache\Local\silka\wt\chicken-dinner-faaa81a9\tk-c7b540cb\packages\standing-demo\out\proof\index.html
exit_code=0
```

LoC del cambio según `git diff --numstat`: `src` +12/-7; `test` +42/-3. Conteo de archivos actuales: `src` 158 líneas; `test` 96 líneas. El conteo solicitado con `npm run loc` no está disponible en este repo: el `package.json` raíz no define el script (`npm.cmd run loc` devuelve `Missing script: "loc"`). La invocación literal `npm run loc` tampoco pudo arrancar en PowerShell porque la política local bloquea `npm.ps1`.
