# Entrega: standing-host

## Cambios

- Añadidos `createHost`, `createWallet`, consolidación y despertar, correcciones humanas idempotentes, transporte entre dos dueños en proceso y servidor HTTP opcional ligado únicamente a `127.0.0.1`.
- El recorrido anfitrión verifica la invitación antes de crear eventos o ejecutar trabajo; registra cada paso con resultado, origen y causa. Las respuestas del worker pasan por `sanitizeUntrusted` y no alteran políticas.
- PA-14 adopta SUP-07: nivel y continuidad leen anfitrión → visitante; el tope lee visitante → anfitrión. `wallet.learn` recibe `interactionId`, `r`, fallo y adopción de quien recibe en ese lazo.
- Se documenta la noche antes de dormir o al despertar (SUP-08). El snapshot JSON se guarda por `SleepPort`; el despertar compara con el checkpoint más reciente.
- README declara qué corre localmente y qué permanece simulado; no hay llamadas `fetch` ni conexión a Sprites reales.

## Requisitos y pruebas

- **FR-01 / T-03:** invitación válida, vencida, servicio incorrecto y ausente; un rechazo no crea lazo ni ejecuta el flujo.
- **FR-04, FR-08 / T-10, T-11:** marca por discontinuidad, fallo que reduce W, nivel new y alternativa de solo lectura; petición parecida sin marca.
- **FR-05, FR-06, FR-07 / T-07, T-08, T-09:** primera compra pide aprobación; monto sobre el techo pide aprobación; tras tres interacciones buenas un pago dentro del tope se registra con origen `simulated`.
- **FR-03, FR-09, FR-10 / T-14:** juicio grabado actualiza el lazo y cada cambio de nivel/tope deja línea con causa y etiqueta.
- **FR-11 / T-15:** corrección humana agrega evento reproducible y no se duplica al repetir la aplicación.
- **FR-12, FR-13 / T-16, T-17:** olvido, poda, diario, checkpoint y diff al despertar.
- **FR-15, FR-16 / T-20, T-21:** salida hostil queda como dato saneado; el reasoner recibe contexto privado de relación.
- **FR-19 / transporte simulado:** conversación en proceso exige dueños distintos y marca la traza como simulada.
- **NFR-03, NFR-06, NFR-07, NFR-11, NFR-13:** respuesta HTTP se cierra, trazabilidad y etiquetas por paso, decisiones de pago limitadas y datos externos no ejecutables. Prueba adicional reemplaza `globalThis.fetch` por una función que falla.

## Verificación ejecutada

- `node toolchain/node_modules/typescript/bin/tsc -p packages/standing-host/tsconfig.json` — salida vacía, código 0.
- `node --test "packages/standing-host/test/**/*.test.ts"` — 10 pruebas, 10 aprobadas, 0 fallidas, 0 omitidas.
- `npm.cmd run loc` — no disponible: el `package.json` raíz no define el script `loc`. PowerShell tampoco permite invocar directamente `npm.ps1` por su política de ejecución. Conteo físico alternativo: `src` 217 líneas; `test` 150 líneas.

## Pendiente y problemas nuevos

- La red del producto todavía no está conectada a Sprites entre cuentas: el transporte implementado solo simula el intercambio en proceso o por HTTP local.
- Adaptadores de continuidad, pagos, diario, worker, reasoner y checkpoint de `standing-ports` no se ejercitaron contra servicios externos en esta entrega; el paquete usa dobles y puertos inyectados.
- Los parámetros de nivel, gasto y similitud siguen siendo provisionales, según PA-03/PA-04.
- Problema detectado del repositorio: falta `npm run loc` en el `package.json` raíz; por eso las cifras de líneas se reportan como conteo físico alternativo.
