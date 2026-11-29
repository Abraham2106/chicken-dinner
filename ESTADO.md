# Estado de Standing

El demo sin red y el anfitrión HTTP están verificados localmente. Las olas 2–4 añadieron el arranque por gateway y la consolidación al despertar. La activación desde `anfitrion-1` sigue pendiente. Véase [la entrega de olas 2–4](audit/entregas/olas-2-4.md), el [informe del prototipo](audit/INFORME-FINAL.md) y el [registro de hallazgos](audit/HALLAZGOS.md).

## Real (corre de verdad, sin red)

| Pieza | Dónde | Evidencia |
|---|---|---|
| Regla de lazos FR-03, con ADR-005 (un fallo nunca sube W) | `packages/standing-core/src/rule.ts` | T-04, T-05 (1200 casos de propiedad) |
| Lazo por dueño y agente; W solo por replay de eventos | `standing-core/src/store.ts`, `types.ts` | T-24, T-30, T-31, `identity-owner.test.ts` |
| Niveles, tope sublineal con techo duro, decisión de pago | `standing-core/src/tiers.ts`, `cap.ts` | T-06, T-07; control `above-ceiling` del demo |
| Exploración con semilla | `standing-core/src/explore.ts` | T-19 de frecuencia (5000 elecciones) |
| Consolidación (olvido y poda) y diff de red | `standing-core/src/consolidate.ts`, `standing-host/src/night.ts` | T-16, T-17 |
| Flujo de punta a punta: invitación HMAC, continuidad, nivel con catálogo, cap de invitación, pago simulado antes del servicio, juicio y diario | `packages/standing-host/src/host.ts`, `wallet.ts` | Suite de standing-host |
| Anfitrión HTTP, invitación revocable en disco y persistencia de la interacción | `packages/standing-host/src/main.ts`, `runtime.ts`, `transport.ts` | Reinicio de proceso en loopback y prueba de clasificación de origen por socket |
| Despertar y diff contra el checkpoint anterior | `packages/standing-host/src/sleep-cycle.ts` | Reloj manual, pausa de 8 h, arranque en frío simulado y peticiones concurrentes |
| Correcciones humanas como eventos | `standing-host/src/corrections.ts` | T-15 |
| Demo de 5 pasos y `/proof` estático con 6 controles negativos ejecutados | `packages/standing-demo/src/run.ts` | `node packages/standing-demo/src/run.ts` → exit 0 |
| Tooling sin red | `toolchain/`, `scripts/run-all.mjs`, `loc.mjs`, `check-encoding.mjs` | Salidas de los gates en la entrega |

## Sembrado

- **Historia previa de la red:** eventos en `packages/standing-demo/fixtures/seed-events.json`, nunca pesos dibujados. Los W salen de la regla.
- **Juicios de Jev del demo:** grabados en `fixtures/jev-recorded.json`. Si falta un juicio, el demo se detiene; no lo inventa.

## Configuración de referencia y activación pendiente

| Servicio | Puerto | Estado del adaptador |
|---|---|---|
| Link (pagos) | `PaymentsPort` | Adaptador sobre `link-payments`, probado solo con su fake. `test:true` se rotula simulado. Los pagos dentro del tope son un registro simulado por diseño (ADR-015) |
| Pinecone (continuidad) | `ContinuityPort` | `double` en el ejemplo. Modo gateway implementado. Faltan rutas de documentos y prueba de continuidad en vivo |
| Jev (juicio) | `JudgePort` | `double` en el ejemplo. Falta confirmar `/v1/systemone` por OpenRouter. H-025 sigue abierto |
| Box (diario) | `JournalPort` | `double` en el ejemplo. La ruta de subida usa `/upload/files/content`. Falta comprobar escritura desde Standing |
| Apify (servicio) | `WorkerPort` | `double` en el ejemplo. El modo gateway usa un crawler de una página, con URL fijada por configuración |
| Ollama Cloud (razonamiento) | `ReasonerPort` | `double` en el ejemplo. El modo gateway admite el modelo configurado |
| Checkpoints de Sprite | `SleepPort` | `double` en el ejemplo. El modo real usa `sprite-env`. Faltan T-18 y T-32 en vivo |
| Comunicación HTTP | transporte de `standing-host` | El socket distingue red de loopback. Faltan el despliegue público de la cuenta A y T-01 entre cuentas |

## Falta

- Validar los adaptadores desde el Sprite y habilitar los que pasen:
  - FR-19, T-01 y T-02: tres Sprites de dos cuentas y Link real.
  - T-13 y T-14: Jev y Box en vivo.
  - NFR-03, NFR-04 y NFR-10: sueño, costo y despertar en frío en Fly.
- Calibrar los parámetros (PA-03) y elegir el servicio concreto del demo (PA-01).
- Usar la exploración (`chooseCounterparty`) en el recorrido real (FR-14).
- Entregables humanos del hackatón (FR-21): repo público, post con @flydotio y formulario.
- Revisión humana del diario (NFR-05) y ensayo cronometrado del demo (T-29).
