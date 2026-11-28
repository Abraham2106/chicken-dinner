# @chicken-dinner/standing-ports

Puertos mínimos de frontera para Standing. Cada resultado de servicio comunica su `origin`; los dobles no usan red. Los adaptadores reciben clientes, transporte o almacenamiento configurados por el llamador. Ninguno trae credenciales ni base URL remota por defecto.

| Puerto | Doble | Adaptador | Paquete heredado | Estado |
|---|---|---|---|---|
| Invite | HMAC aleatorio por instancia | No aplica | — | Simulado |
| Payments | Decisor inyectable y libro simulado | LinkPayments | `link-payments` | Adaptador ejercitado contra fake |
| Continuity | Hash de bolsa de palabras + coseno | Pinecone | `pinecone` | Adaptador disponible; fake server heredado |
| Judge | Grabaciones requeridas | Jev | `jev` | Adaptador ejercitado contra fake |
| Journal | Líneas en memoria | Box | `box` | Adaptador ejercitado contra fake; Box heredado no expone upload de versión |
| Worker | Datasets por servicio | Apify | `apify` | Adaptador ejercitado contra fake |
| Reasoner | Plantilla determinista | Ollama Cloud | `ollama-cloud` | Adaptador recibe cliente/transport; salida tagged |
| Sleep | Snapshots en memoria | Checkpoint manager + FileStore | `checkpoints` | Adaptador guarda JSON antes del checkpoint |

Los pagos automáticos se registran siempre como `simulated` (ADR-015). El adaptador Link usa tarjetas de prueba por defecto (`test: true`) y devuelve `origin: simulated`; solo con `createLinkPaymentsAdapter(client, false)` solicita una tarjeta no de prueba y devuelve `origin: real`. Las invitaciones están firmadas, pero son stateful: el doble solo reconoce tokens emitidos por esa instancia. La similitud local es un fallback determinista de palabras, no un embedding semántico. `sanitizeUntrusted` solo produce texto acotado y una marca de sospecha; no ejecuta contenido.

El adaptador de Jev usa texto de justificación que venga en la respuesta extendida (`rationale`, `reasoning`, `explanation` o `justification`). El contrato actual de Jev solo devuelve score/confidence y elección; cuando no hay justificación textual, el rationale lo dice expresamente: `Jev no devuelve justificación textual; score ...; confidence ...`. El score y la confianza no se presentan como explicación.

El catálogo obligatorio tiene la forma `{ search: 'read', edit: 'write' }` y se configura una vez en el host; el host lo entrega al Worker en cada ejecución. Memory Worker y Apify usan ese mismo catálogo: un servicio no catalogado siempre se rechaza, y `read-only` solo admite servicios marcados `read`. Apify también comprueba el catálogo antes de iniciar un Actor. No existe una lista separada de nombres de escritura.

El adaptador de Box crea un archivo por línea con nombres sucesivos porque el cliente heredado solo tiene `uploadNewFile`; no afirma crear una versión Box del mismo archivo. `read()` lista la carpeta y descarga los archivos ordenados por nombre, incluyendo archivos nuevos con líneas `REVERTIR ...` o `CORREGIR ...`; la carpeta configurada para el diario debe estar dedicada a Standing. El adaptador de checkpoints guarda el JSON y el índice de referencias antes de crear el checkpoint. El ID se asocia con la referencia a través del comentario del checkpoint, así una instancia nueva puede recuperar el snapshot desde el disco restaurado.

## Trabajo pendiente para el bulk

- Persistir/configurar el índice de Pinecone.
- Box: cuando el paquete heredado agregue una operación versionada, migrar de archivos sucesivos a versiones Box auténticas. FR-11 se cubre con archivos nuevos legibles; las versiones Box auténticas siguen pendientes.
- Añadir persistencia durable para los dobles de journal/sleep si se requiere reinicio de proceso.
