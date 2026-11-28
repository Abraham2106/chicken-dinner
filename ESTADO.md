# Estado de Standing

Prototipo local sin red, al 28 nov 2026. Detalle completo en [audit/INFORME-FINAL.md](audit/INFORME-FINAL.md); registro de hallazgos en [audit/HALLAZGOS.md](audit/HALLAZGOS.md).

## Real (corre de verdad, sin red)

| Pieza | Dónde | Evidencia |
|---|---|---|
| Regla de lazos FR-03, con ADR-005 (un fallo nunca sube W) | `packages/standing-core/src/rule.ts` | T-04, T-05 (1200 casos de propiedad) |
| Lazo por dueño y agente; W solo por replay de eventos | `standing-core/src/store.ts`, `types.ts` | T-24, T-30, T-31, `identity-owner.test.ts` |
| Niveles, tope sublineal con techo duro, decisión de pago | `standing-core/src/tiers.ts`, `cap.ts` | T-06, T-07; control `above-ceiling` del demo |
| Exploración con semilla | `standing-core/src/explore.ts` | T-19 de frecuencia (5000 elecciones) |
| Consolidación (olvido y poda) y diff de red | `standing-core/src/consolidate.ts`, `standing-host/src/night.ts` | T-16, T-17 |
| Flujo de punta a punta: invitación HMAC, continuidad, nivel con catálogo, cap de invitación, pago antes del servicio, juicio, aprendizaje de los dos lazos y diario por cada cambio de W | `packages/standing-host/src/host.ts`, `wallet.ts` | 25 tests de standing-host |
| Correcciones humanas como eventos | `standing-host/src/corrections.ts` | T-15 |
| Demo de 5 pasos y `/proof` estático con 6 controles negativos ejecutados | `packages/standing-demo/src/run.ts` | `node packages/standing-demo/src/run.ts` → exit 0 |
| Tooling sin red | `toolchain/`, `scripts/run-all.mjs`, `loc.mjs`, `check-encoding.mjs` | 32/32 typecheck; 2179 tests (1 skip preexistente) |

## Sembrado

- **Historia previa de la red:** eventos en `packages/standing-demo/fixtures/seed-events.json`, nunca pesos dibujados. Los W salen de la regla.
- **Juicios de Jev del demo:** grabados en `fixtures/jev-recorded.json`. Si falta un juicio, el demo se detiene; no lo inventa.

## Simulado (detrás de un puerto con un doble; nunca se llamó al servicio real)

| Servicio | Puerto | Estado del adaptador |
|---|---|---|
| Link (pagos) | `PaymentsPort` | Adaptador sobre `link-payments`, probado solo con su fake. `test:true` se rotula simulado. Los pagos dentro del tope son un registro simulado por diseño (ADR-015) |
| Pinecone (continuidad) | `ContinuityPort` | Adaptador probado con el fake; el demo compara palabras |
| Jev (juicio) | `JudgePort` | Adaptador probado con el fake; la API no devuelve justificación textual (H-025) |
| Box (diario) | `JournalPort` | Adaptador probado con el fake (un archivo por línea); la ruta del gateway real no está verificada (H-016) |
| Apify (servicio) | `WorkerPort` | Adaptador probado con el fake; respeta el permiso del nivel |
| Ollama Cloud (razonamiento) | `ReasonerPort` | Adaptador probado con un transporte fake |
| Checkpoints de Sprite | `SleepPort` | Adaptador probado con el fake; índice persistido antes del checkpoint |
| Comunicación entre Sprites de dos cuentas | transporte de `standing-host` | En proceso y HTTP en 127.0.0.1, rotulado simulado (H-030) |

## Falta

- Conectar los adaptadores a los servicios reales por el gateway de Sprites:
  - FR-19, T-01 y T-02: tres Sprites de dos cuentas y Link real.
  - T-13 y T-14: Jev y Box en vivo.
  - NFR-03, NFR-04 y NFR-10: sueño, costo y despertar en frío en Fly.
- Arreglos propuestos y sin aplicar:
  - **H-049:** usar `Object.hasOwn` al leer el catálogo de servicios.
  - **H-035:** que el juez evalúe el resultado saneado del worker, no el texto del reasoner.
  - **H-064:** normalizar las rutas en `check-encoding`.
- Calibrar los parámetros (PA-03) y elegir el servicio concreto del demo (PA-01).
- Usar la exploración (`chooseCounterparty`) en el recorrido real (FR-14).
- Entregables humanos del hackatón (FR-21): repo público, post con @flydotio y formulario.
- Revisión humana del diario (NFR-05) y ensayo cronometrado del demo (T-29).
