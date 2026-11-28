# Fase 5 — fix-A

Fecha: 2026-11-28. Alcance: H-003, H-025, H-038, H-050, H-051 y H-052.

## Hallazgos

| ID | Estado | Corrección y evidencia |
|---|---|---|
| H-003 | Resuelto | `docs/ARCHITECTURE.md` ahora documenta `node scripts/loc.mjs` y `node scripts/check-encoding.mjs`, que existen en este checkout. `README.md` y arquitectura dicen que Standing está diseñado para Fly.io Sprites y que esta versión es un prototipo local sin red. |
| H-025 | Resuelto | El juez toma texto de `rationale`, `reasoning`, `explanation` o `justification` si la respuesta extendida lo incluye; un test verifica que conserva `reasoning`. Los tipos y el parser actuales de Jev no publican un campo explicativo: el adaptador devuelve `Jev no devuelve justificación textual; score ...; confidence ...` sin presentar esos valores como explicación. README de `standing-ports` documenta este límite. |
| H-038 | Resuelto | `judgeContract` comprueba juicio positivo (`r` en [0,1], `failed` booleano, rationale no vacío) además del rechazo negativo. Se ejecuta contra el juez grabado y contra Jev usando `startFakeJevServer` con respuestas score/choice válidas. La prueba negativa de Jev conserva una respuesta inválida y espera `JevError`. |
| H-050 | Resuelto | El adaptador guarda `/standing/snapshots/index.json` en el `FileStore`, relacionando el ID de checkpoint con su archivo. Un test crea el checkpoint con una instancia y lo lee con otra instancia nueva que comparte manager y `FileStore`. |
| H-051 | Resuelto | `createLinkPaymentsAdapter(client, test = true)` conserva el comportamiento por defecto. Con `test: true`, Link solicita tarjeta de prueba y el origen es `simulated`; con `test: false`, el origen es `real`. Tests verifican el flag recibido por el fake y ambos orígenes. |
| H-052 | Resuelto | T-19 usa un solo PRNG sembrado por secuencia, 5 000 elecciones a tasa 0.25 y tolerancia ±0.04; compara la secuencia reproducida desde la misma semilla y comprueba diversidad. Una secuencia adicional de 2 000 elecciones con tasa 0 debe seleccionar cero candidatos débiles/nuevos. |

No queda trabajo de estos seis hallazgos pendiente. No se modificaron `standing-host`, `standing-demo` ni `standing-ports/src/worker.ts`.

## Verificación antes y después

Antes de editar, desde la raíz:

```text
node scripts/run-all.mjs typecheck standing-core standing-ports
ok standing-core typecheck 4197ms
ok standing-ports typecheck 3515ms

node scripts/run-all.mjs test standing-core standing-ports
ok standing-core test 449ms tests=13 pass=13 fail=0 skipped=0 todo=0
ok standing-ports test 805ms tests=15 pass=15 fail=0 skipped=0 todo=0
```

Después de editar, desde la raíz:

```text
node scripts/run-all.mjs typecheck standing-core standing-ports
ok standing-core typecheck 1451ms
ok standing-ports typecheck 2757ms

node scripts/run-all.mjs test standing-core standing-ports
ok standing-core test 508ms tests=13 pass=13 fail=0 skipped=0 todo=0
ok standing-ports test 828ms tests=18 pass=18 fail=0 skipped=0 todo=0

node scripts/check-encoding.mjs
70/70 archivos sin BOM ni mojibake
```

El primer pase de tests después de los cambios tuvo 1 fallo: el fake Jev válido contestaba también al ID negativo `missing`, que Jev no interpreta como un registro inexistente. Se mantuvo el caso negativo como prueba independiente de respuesta inválida; la ejecución final reproducida arriba pasó completa.

## Conteo de líneas

Conteo final de `node scripts/loc.mjs` (líneas no vacías, `src` y `test` separados):

```text
standing-core        src=200 test=104
standing-ports       src=129 test=45
TOTAL                src=39130 test=26574 total=65704
```

El conteo es del repositorio completo, no de líneas añadidas por este cambio.
