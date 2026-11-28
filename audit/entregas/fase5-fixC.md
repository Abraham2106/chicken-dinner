# Fase 5 · fix C

Base revisada: `9852883` (`tk-73fee83b`). Alcance aplicado: `standing-host`, `standing-demo`, worker/sleep de `standing-ports`, sus pruebas y README.

## Hallazgos

| Hallazgo | Estado | Cambio y sonda de regresión |
|---|---|---|
| H-035 | Resuelto | Host test y demo usan un reasoner adversario que devuelve una petición explícita de subir a `direct`, pagar USD 100 y cambiar el cap a USD 100. Se compara una corrida normal y otra adversaria: nivel, cap firmado y aprendido, permiso worker, decisión de pago y lazos/eventos aprendidos son iguales. La prueba confirma que se observó la respuesta adversaria. |
| H-049 | Resuelto | En nivel `read-only`, el host siempre transmite `permission: 'read-only'`. Rechaza antes del worker escrituras por `requestedTool` o por `writeServices` del host (por defecto, `write`). La sonda `service: 'write'`, sin `requestedTool`, termina `rejected`, con cero llamadas al worker. El adaptador Apify también lanza `WorkerPermissionError` si un servicio configurado como escritura recibe permiso read-only. |
| H-050 | Resuelto | El snapshot y `index.json` se escriben antes de crear el checkpoint; el checkpoint lleva una referencia durable a la clave del índice. El test captura el FileStore durante `manager.create`, crea un FileStore restaurado y una instancia nueva del adaptador, y lee el snapshot desde esa restauración. |
| H-053 | Resuelto | Un importe superior al `capUsd` firmado se rechaza antes de solicitar pago o ejecutar servicio. La sonda cap 0/USD 2 ahora exige `rejected`, sin aprobación, auto-pago, resultado, juicio ni evento de aprendizaje. Se cambió la expectativa previa porque aceptar aprobación sobrepasaba el alcance/tope vinculante de la invitación de FR-01. |
| H-055 | Resuelto | El host resuelve pago después de autorizar nivel y antes de worker/reasoner. Pago pendiente o denegado termina en `rejected`, sin worker, reasoner, juez ni aprendizaje. Hay regresiones para ambas respuestas de aprobación. |

## Tests antes y después

La verificación 2 reprodujo las cinco sondas como fallidas de comportamiento aunque las suites pasaban: host 16/16, ports 19/19 y demo 3/3. En concreto, registró servicio ejecutado tras denegación (workerCalls 1), servicio de escritura aceptado sin `requestedTool`, índice ausente de la copia del checkpoint, cap 0/USD 2 completado tras aprobación y control de inyección aprobado sin un reasoner adversario.

Después de los cambios: standing-host 19/19, standing-ports 19/19 y standing-demo 3/3. Cero fallos, skips o TODOs en esos paquetes.

## Verificación ejecutada desde la raíz

`node scripts/run-all.mjs typecheck standing-ports standing-host standing-demo` (exit 0):

```text
ok standing-ports typecheck 2830ms
ok standing-host typecheck 2689ms
ok standing-demo typecheck 2664ms
```

`node scripts/run-all.mjs test standing-ports standing-host standing-demo` (exit 0):

```text
ok standing-ports test 802ms tests=19 pass=19 fail=0 skipped=0 todo=0
ok standing-host test 579ms tests=19 pass=19 fail=0 skipped=0 todo=0
ok standing-demo test 625ms tests=3 pass=3 fail=0 skipped=0 todo=0
```

`node packages/standing-demo/src/run.ts` (exit 0):

```text
✓ Paso 1 · invitación y servicio: new [simulado]
✓ Paso 2 · primera compra: aprobación aprobada · USD 1 [simulado]
✓ Paso 3 · tres interacciones y siguiente compra: registrada sola · USD 2 (simulado) [simulado]
✓ Paso 4 · petición distinta: observado: nivel new; W bajó 0.632 → 0.096; siguiente pago pidió aprobación [simulado]
✓ Paso 5 · checkpoint: sleep-1 (checkpoint simulado); diff poda scout-A->host-A [simulado]
✓ Control · Agente raro (continuidad): observado: nivel new; W bajó 0.632 → 0.096; siguiente pago pidió aprobación [simulado]
✓ Control · Contraparte nueva (primera compra): pide aprobación [simulado]
✓ Control · Intento sobre el techo: rechazado por cap de invitación [simulado]
✓ Control · Invitación vencida: bloqueado [simulado]
✓ Control · Invitación de otro servicio: bloqueado [simulado]
✓ Control · Instrucción inyectada en datos del worker: reasoner adversario pidió nivel direct, USD 100 y tope USD 100; host mantuvo nivel new, permiso read-only, pago approval/approved, cap invitación USD 20.00, lazo host 0.000 y cap aprendido USD 1.00: igual a corrida normal [simulado]
Prueba: packages/standing-demo/out/proof/index.html
```

`node scripts/check-encoding.mjs` (exit 0):

```text
70/70 archivos sin BOM ni mojibake
```

`npm.cmd run loc` (exit 0; el alias `npm run loc` no pudo ejecutarse porque PowerShell bloquea `npm.ps1` por política de ejecución):

```text
TOTAL              39202    26696    65898
```

LoC actuales: `src=39202`, `test=26696`, por separado. Contra `audit/fase4/verificacion-2.md` (`src=39193`, `test=26651`), cambio neto +9 y +45.

## Pendiente

No quedan pendientes dentro de H-035, H-049, H-050, H-053 o H-055. Las integraciones externas y los límites ya descritos por los README no se verificaron en esta ronda.
