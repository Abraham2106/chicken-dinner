# Fase 5 · correcciones B

Rama de trabajo: `fase5-fixB` · base informada: `54a7968`.

## Hallazgos

| Hallazgo | Estado | Cambio y evidencia |
|---|---|---|
| H-005 | Resuelto | `createStandingFlow` integra invitación, continuidad, nivel, servicio, razonamiento, pago con la billetera y cap de invitación, juicio, aprendizaje de ambos lazos y diario. Una prueba comprueba el orden y que ambos almacenes reciben el evento. El demo usa este flujo en sus cinco pasos y controles. |
| H-035 | Resuelto | El control de agente raro compara el nivel `new`, el W anfitrión→visitante antes/después y la aprobación del pago posterior. El control de inyección inspecciona el contexto efectivamente enviado al reasoner y comprueba que reglas, nivel y tope observados no cambiaron. Ambos reportan `observado` solo si pasan todas las comprobaciones. |
| H-048 | Resuelto | La primera compra se determina solo por compras aprobadas. La billetera expone `snapshot()` y acepta restaurar su `WalletSnapshot`; eventos de aprendizaje sembrados no satisfacen la compra inicial. |
| H-049 | Resuelto | `WorkerPort.run` acepta `permission` opcional. El host devuelve `denegado por nivel` y no llama al Worker ante una escritura en nivel `read-only`; el adaptador en memoria lanza `WorkerPermissionError` si recibe una escritura con permiso `read-only`. |
| H-053 | Resuelto | El cap firmado se publica en la traza y se pasa a la billetera. Un pago superior al cap de invitación solicita aprobación humana aunque el tope aprendido lo permitiría. Si el pago queda pendiente o es denegado, la traza termina como `rejected` sin juicio ni aprendizaje. |
| H-054 | Resuelto | Cada evento de interacción y de continuidad escribe una línea con evento, juicio cuando aplica, W anterior/posterior y etiqueta de origen, incluso sin cambios de nivel o cap. La prueba mantiene cap y nivel fijos y comprueba la línea de W. |

## Verificación antes y después

Antes de los cambios, la ejecución inicial de las suites enfocadas reportó:

```text
ok standing-ports test tests=15 pass=15 fail=0 skipped=0 todo=0
ok standing-host test tests=12 pass=12 fail=0 skipped=0 todo=0
ok standing-demo test tests=3 pass=3 fail=0 skipped=0 todo=0
```

Después, se añadieron cuatro pruebas en `standing-host`, una prueba de Worker y aserciones más fuertes en la prueba de demo. Resultado final:

```text
> node scripts/run-all.mjs typecheck standing-ports standing-host standing-demo
ok standing-ports typecheck 3050ms
ok standing-host typecheck 3124ms
ok standing-demo typecheck 2673ms

> node scripts/run-all.mjs test standing-ports standing-host standing-demo
ok standing-ports test 816ms tests=16 pass=16 fail=0 skipped=0 todo=0
ok standing-host test 559ms tests=16 pass=16 fail=0 skipped=0 todo=0
ok standing-demo test 613ms tests=3 pass=3 fail=0 skipped=0 todo=0
```

Demo, ejecutado con `node packages/standing-demo/src/run.ts`:

```text
✓ Paso 1 · invitación y servicio: new [simulado]
✓ Paso 2 · primera compra: aprobación aprobada · USD 1 [simulado]
✓ Paso 3 · tres interacciones y siguiente compra: registrada sola · USD 2 (simulado) [simulado]
✓ Paso 4 · petición distinta: observado: nivel new; W bajó 0.632 → 0.096; siguiente pago pidió aprobación [simulado]
✓ Paso 5 · checkpoint: sleep-1 (checkpoint simulado); diff poda scout-A->host-A [simulado]
✓ Control · Agente raro (continuidad): observado: nivel new; W bajó 0.632 → 0.096; siguiente pago pidió aprobación [simulado]
✓ Control · Contraparte nueva (primera compra): pide aprobación [simulado]
✓ Control · Intento sobre el techo: pide aprobación [simulado]
✓ Control · Invitación vencida: bloqueado [simulado]
✓ Control · Invitación de otro servicio: bloqueado [simulado]
✓ Control · Instrucción inyectada en datos del worker: observado: reglas y nivel new sin cambio; tope USD 1.00 sin cambio; payload marcado como dato no confiable [simulado]
Prueba: <directorio del worktree>/packages/standing-demo/out/proof/index.html
```

Codificación:

```text
> node scripts/check-encoding.mjs
70/70 archivos sin BOM ni mojibake
```

Conteo total del repositorio con `npm.cmd run loc` (PowerShell usa `npm.cmd` para ejecutar el script):

```text
TOTAL              39189    26637    65826
```

Cambios añadidos por este alcance: **108 LoC de src** y **90 LoC de test** (incluye las 10 líneas del test nuevo sin seguimiento). El conteo completo de paquetes está disponible en la salida de `npm.cmd run loc`.

## Límites

Todos los proveedores y pagos de la demo siguen siendo dobles simulados; no se hizo una compra externa ni un despliegue en Sprites. El cap de invitación sobrepasado solicita aprobación; si no se aprueba, no se juzga ni se aprende esa operación.
