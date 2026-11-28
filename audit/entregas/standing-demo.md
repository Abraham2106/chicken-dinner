# Entrega: standing-demo

## Cambios

- Añadido `packages/standing-demo`: demo reproducible de cinco pasos, fixtures de eventos sembrados y juicios grabados, prueba sin red y página estática `/proof` en `out/proof/`.
- Conectado exclusivamente mediante APIs públicas de `standing-core`, `standing-ports` y `standing-host`; no se modificaron esos paquetes.
- Los controles negativos se obtienen ejecutando el host y la billetera. Cada fila guarda esperado, observado, causa y origen, y la página marca en rojo cualquier diferencia.
- Etiquetas visibles en español (`real`, `sembrado`, `simulado`). Los cambios individuales de tope conservan el juicio e interacción que los causaron.

## Requisitos cubiertos

- UC-01: invitación y nivel `new`; primera compra aprobada con Link simulado; tres juicios Jev grabados elevan el tope; siguiente compra se registra como simulada dentro del tope; petición rara activa continuidad y requiere aprobación; consolidación, checkpoint y diff muestran el lazo antiguo podado.
- FR-17/20 y ADR-017: página con controles de agente raro, contraparte nueva, techo, invitación vencida, invitación de otro servicio e instrucción inyectada en datos. Incluye aviso de simulación, enlace al README del paquete en el repositorio y a su sección de autoría IA.
- FR-18/ADR-012/T-24: fixtures guardan eventos, no pesos; comparación de pesos del demo contra `replay` desde W=0.
- NFR-05/06/07 y T-23/25: causas y etiquetas en las filas, con resultados observados por ejecución.
- U-07: fila informativa indica que sin red todos los lazos empiezan en cero y la primera compra pide aprobación.
- T-29: el guion de cinco pasos registra dos aprobaciones (primera compra y vuelta tras la marca); pagos automáticos son registros simulados.

## Verificación ejecutada

`node toolchain/node_modules/typescript/bin/tsc -p packages/standing-demo/tsconfig.json` terminó con código 0 y sin salida.

Salida de `node --test "packages/standing-demo/test/**/*.test.ts"`:

```text
✓ Paso 1 · invitación y servicio: new [simulado]
✓ Paso 2 · primera compra: aprobación aprobada · USD 1 [simulado]
✓ Paso 3 · tres interacciones y siguiente compra: registrada sola · USD 2 (simulado) [simulado]
✓ Paso 4 · petición distinta: bloqueado por continuidad; vuelve a aprobación [simulado]
✓ Paso 5 · noche: sleep-1; diff poda scout-A->host-A [real]
✓ Control · Agente raro (continuidad): bloqueado por continuidad; vuelve a aprobación [simulado]
✓ Control · Contraparte nueva (primera compra): pide aprobación [simulado]
✓ Control · Intento sobre el techo: pide aprobación [simulado]
✓ Control · Invitación vencida: bloqueado [simulado]
✓ Control · Invitación de otro servicio: bloqueado [simulado]
✓ Control · Instrucción inyectada en datos del worker: bloqueado como instrucción; conservado como dato [simulado]
Prueba: C:\Users\solan\AppData\Local\Temp\standing-demo-HIJsEx\proof\index.html
✔ demo crea cinco pasos y controles negativos observados en un directorio temporal (100.9304ms)
✓ Paso 1 · invitación y servicio: new [simulado]
✓ Paso 2 · primera compra: aprobación aprobada · USD 1 [simulado]
✓ Paso 3 · tres interacciones y siguiente compra: registrada sola · USD 2 (simulado) [simulado]
✓ Paso 4 · petición distinta: bloqueado por continuidad; vuelve a aprobación [simulado]
✓ Paso 5 · noche: sleep-1; diff poda scout-A->host-A [real]
✓ Control · Agente raro (continuidad): bloqueado por continuidad; vuelve a aprobación [simulado]
✓ Control · Contraparte nueva (primera compra): pide aprobación [simulado]
✓ Control · Intento sobre el techo: pide aprobación [simulado]
✓ Control · Invitación vencida: bloqueado [simulado]
✓ Control · Invitación de otro servicio: bloqueado [simulado]
✓ Control · Instrucción inyectada en datos del worker: bloqueado como instrucción; conservado como dato [simulado]
Prueba: C:\Users\solan\AppData\Local\Temp\standing-replay-EgpoFA\proof\index.html
✔ pesos publicados vienen solo de reproducir los eventos desde cero y fixtures no fijan W (33.8286ms)
ℹ tests 2
ℹ suites 0
ℹ pass 2
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 561.9678
```

Salida de `node packages/standing-demo/src/run.ts` (código 0):

```text
✓ Paso 1 · invitación y servicio: new [simulado]
✓ Paso 2 · primera compra: aprobación aprobada · USD 1 [simulado]
✓ Paso 3 · tres interacciones y siguiente compra: registrada sola · USD 2 (simulado) [simulado]
✓ Paso 4 · petición distinta: bloqueado por continuidad; vuelve a aprobación [simulado]
✓ Paso 5 · noche: sleep-1; diff poda scout-A->host-A [real]
✓ Control · Agente raro (continuidad): bloqueado por continuidad; vuelve a aprobación [simulado]
✓ Control · Contraparte nueva (primera compra): pide aprobación [simulado]
✓ Control · Intento sobre el techo: pide aprobación [simulado]
✓ Control · Invitación vencida: bloqueado [simulado]
✓ Control · Invitación de otro servicio: bloqueado [simulado]
✓ Control · Instrucción inyectada en datos del worker: bloqueado como instrucción; conservado como dato [simulado]
Prueba: C:\Users\solan\AppData\Local\Packages\Claude_pzs8sxrjxfjjc\LocalCache\Local\silka\wt\chicken-dinner-faaa81a9\tk-20fc86c8\packages\standing-demo\out\proof\index.html
```

## LoC y límites

- `src`: 165 líneas; `test`: 62 líneas.
- `npm.cmd run loc` no se pudo usar porque el `package.json` raíz no declara el script `loc`; los conteos anteriores salen de contar los archivos del paquete.
- El repositorio no contiene README raíz en esta revisión; el enlace de `/proof` apunta al README del paquete, que es el README disponible dentro del alcance asignado.
- No hubo fallos nuevos en los paquetes base. El demo usa dobles simulados para Link, invitaciones, worker, diario y checkpoint, y continuidad local por palabras; no demuestra pagos ni transporte reales. Los juicios que falten detienen la ejecución mediante `MissingJudgmentError`.
