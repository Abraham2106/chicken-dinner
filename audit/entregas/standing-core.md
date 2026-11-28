# Entrega: standing-core

## Cambios

Se añadió `packages/standing-core`, un paquete de lógica pura para la red dirigida de relaciones de Standing. Incluye eventos y tipos, regla reproducible, parámetros por defecto, store/replay, niveles, topes y decisión de pago, PRNG/exploración, consolidación con marca de poda, diff de red y líneas legibles de diario. `BondStore` guarda solo eventos y claves podadas en snapshots JSON; un append reconstruye solo la relación afectada. El dueño asociado al lazo `from → to` es el dueño del agente destino; se rechaza un evento si falta cualquiera de los dos dueños o si no coincide con su `AgentRef`.

`DEFAULT_PARAMS` está identificado en README como provisional (PA-03). La corrección humana se implementa como evento que fija W. La poda conserva la historia; los snapshots pueden restaurar ese estado sin escribir un peso directamente.

## Requisitos cubiertos

- Regla y propiedades de T-04/T-05, incluyendo resultado dentro de [0,1], validación de outcome/NaN y no aumento ante fallo.
- FR-02/FR-18, T-24, T-30 y T-31: replay desde historia, inicio en cero, dueño requerido, snapshot serializable y contador de lazos recalculados.
- FR-04/T-06: selección de nivel y detección de transición.
- FR-05/T-07: cap monótono, piso en W=0, techo y controles de aprobación humana.
- FR-12: evento de olvido por tiempo y poda como marca con historial preservado.
- FR-14/T-19: exploración seeded hacia W débiles/nuevos.
- Prueba adicional de líneas del diario y diff de red.

**H-005: parcial.** Ya existe el núcleo de regla, niveles, tope, diario como formato de línea y consolidación. Continúan fuera de este paquete la invitación/servidor, verificación de continuidad con Pinecone, integración de Box, pagos y demo end-to-end; por eso no se cierra el hallazgo de producto completo.

## Decisiones mínimas y hallazgos

La especificación combina la ecuación que permite refuerzo con `c=1` y `φ=1` con la propiedad obligatoria `φ=1 ⇒ ΔW≤0`. Eso es matemáticamente incompatible para todas las entradas. Se priorizó la garantía de ADR-005: si `failed=1`, el refuerzo se anula; castigo y olvido conservan sus términos negativos. README describe la interpretación.

`consolidate` usa el reloj ISO que recibe, mide días fraccionarios desde el último evento y agrega `decay` únicamente si pasó tiempo positivo. Una relación podada permanece consultable y reaparece como activa si recibe un nuevo evento. El dueño del lazo se toma de `toOwner`, ya que el lazo es dirigido hacia el agente contraparte (ADR-002). La exploración de candidatos débiles es uniforme entre W bajo el umbral; el caso usual explota el mayor W.

## Verificación ejecutada

- `node toolchain/node_modules/typescript/bin/tsc -p packages/standing-core/tsconfig.json` — salida vacía, código 0.
- `node --test "packages/standing-core/test/**/*.test.ts"` — 12 tests, 12 pass, 0 fail, 0 skipped, 0 todo.
- Primer ciclo de tests antes de reparar: 5 pass / 7 fail; identificó validación accidental de parámetros adicionales y el refuerzo de evento fallido. Ambos quedaron corregidos; el resultado final anterior es el que cuenta como verificación vigente.
- `npm run loc` — PowerShell bloqueó el shim `npm.ps1` por política de ejecución. `npm.cmd run loc` sí arrancó, pero no existe el script `loc` en el checkout; no hay script raíz `package.json`. El conteo del paquete se reporta por separado abajo.

## Conteo y pendientes

El comando dedicado del monorepo para LoC no está disponible en este checkout. Conteo bruto (líneas no vacías) del paquete: src 198 líneas, 	est 84 líneas; estos números incluyen líneas de código y tipos, no cuentan README/config. No se añadió dependencia.

Pendiente: calibrar PA-03; conectar el core con persistencia, entrada/invitaciones, Box, continuidad y pago en paquetes de integración; ejecutar integración end-to-end y resolver el resto de H-005.


