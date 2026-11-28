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

Los pagos automáticos se registran siempre como `simulated` (ADR-015). Las invitaciones están firmadas, pero son stateful: el doble solo reconoce tokens emitidos por esa instancia. La similitud local es un fallback determinista de palabras, no un embedding semántico. `sanitizeUntrusted` solo produce texto acotado y una marca de sospecha; no ejecuta contenido.

El adaptador de Box crea un archivo por línea con nombres sucesivos porque el cliente heredado solo tiene `uploadNewFile`; no afirma crear una versión Box del mismo archivo. `read()` lista la carpeta y descarga los archivos ordenados por nombre, incluyendo archivos nuevos con líneas `REVERTIR ...` o `CORREGIR ...`; la carpeta configurada para el diario debe estar dedicada a Standing. El adaptador de checkpoints guarda el JSON en `FileStore` antes de crear el checkpoint. El acceso a snapshots está disponible en la instancia del adaptador; los IDs no se vuelven a asociar automáticamente después de reiniciar el proceso.

## Trabajo pendiente para el bulk

- Persistir el índice de Pinecone cuando sea configurable y reconectar snapshots de checkpoints tras reiniciar el proceso.
- Box: cuando el paquete heredado agregue una operación versionada, migrar de archivos sucesivos a versiones Box auténticas. FR-11 se cubre con archivos nuevos legibles; las versiones Box auténticas siguen pendientes.
- Añadir persistencia durable para los dobles de journal/sleep si se requiere reinicio de proceso.
