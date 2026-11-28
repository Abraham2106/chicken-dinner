# Plan: Semestre (entrada de Fly.io Hacksgiving 2026)

> Un agente que se gana el contexto de tu curso: convierte cada comentario del profe en una lección citada y te dice qué falta antes de entregar, **sin escribir por vos**.

Fuente: `investigacion-profunda.md` (27 nov 2026). Es el concepto que la investigación recomienda: el único libre en el tablero, personal (TEC, en español) y fiel a la idea de "un agente que se gana su propio contexto".

## Reglas del manager
- Claude (manager) escribe **una sola línea de código** en todo el proyecto: la regla que bloquea sobrescribir archivos en Box (`upload/files/{id}/content`), porque en el plan gratis de Box "sobrescribir es borrar". Todo lo demás lo escriben subagentes.
- Claude revisa, verifica e integra. Nada entra a `main` sin que Claude corra `tsc` y los tests.
- Cero dependencias de runtime (reproducible, como le importa a Daniel). Toolchain compartido solo para `tsc`.

## Fechas (hora de Costa Rica)
| Cuándo | Meta |
|---|---|
| Vie 27, tarde-noche | Oleada 0: clientes de conectores, dominio puro, operación del Sprite, datos de demo y docs. Humano: cuentas, conectores y login. |
| Sáb 28, mañana | Oleada 1: pipeline de punta a punta con fakes, página web, runner de métricas. Calibración de Jev con 30 comentarios reales etiquetados. |
| Sáb 28, tarde | Oleada 2: despliegue en el Sprite, prueba en vivo de conectores, corrida real sobre un curso terminado, toma completa del video. Probar el script de reconstrucción. |
| Dom 29, hasta 20:00 | /judge, /proof con fallos, ESTADO.md, video de 2–3 min, post y formulario. Cierre oficial: lun 30, 02:00. |

Si falta tiempo se recorta en este orden: Apify → Pinecone entre cursos → cambio de modelo en vivo. **Nunca** se recortan: diff de checkpoints, métrica de punta a punta con sus fallos, y la regla de no escribir por el estudiante.

## Arquitectura (sobre el monorepo `chicken-dinner`)
| Pieza | Dónde | Trabajo |
|---|---|---|
| Sprite casa | `apps/semestre` como service en `:8080` | Loop, lecciones, página, métricas. Ninguna llave en el Sprite. |
| Gateway de conectores | `packages/connectors` | Transporte `https://api.sprites.dev/v1/gateway/<provider>/<connection_id>/<path>` sin Authorization; modo directo solo para desarrollo local. |
| Ollama Cloud | `packages/connectors` | Lee el curso completo con un modelo abierto de 1M de contexto; redacta lecciones y avisos; mide `prompt_eval_cached_count`. |
| TypeSafe (Jev) | `packages/connectors` | `POST /v1/systemone`: Noul, Choice, Score. Probabilidad inválida (NaN, ∞, fuera de [0,1]) = "no sé", nunca "no". Plan B: OpenRouter `/api/v1/systemone`. |
| Box | `packages/box-course` | Fuente de verdad: programa, rúbrica, enunciados, comentarios, borradores. Solo lee, lista y crea archivos nuevos y fechados. Nunca sobrescribe ni borra. |
| Pinecone | `packages/pinecone` | Un índice, un namespace por curso; lecciones con metadatos de procedencia; `multilingual-e5-large` (≤ 507 tokens por lección), rerank `bge-reranker-v2-m3`. |
| Apify | `packages/apify` | Website Content Crawler sobre la documentación oficial que pide un enunciado, con tope de páginas; cita URL, fecha y `run_id`. |
| Dominio | `apps/semestre/src/domain` | Esquema de lección, puertas de entrada y salida, tabla de verdad, modo sombra, cascada verificada, chequeos deterministas, linaje por sha1, métricas. |
| Operación | `scripts/sprite` | Service, heartbeat de la Tasks API, checkpoints con comentario y diff, prueba de conectores, reconstrucción desde git + Box + Pinecone. |

## El flujo (lo que el demo muestra)
1. **Ingesta**: Ollama lee el curso entero (contador: % leído, nada compactado, llamadas, caché medida).
2. **Puerta de entrada** (qué se guarda): Noul "¿el comentario pide algo accionable?" → fan-out (¿general o solo de esa tarea?, ¿qué criterio de la rúbrica? + Noul compañera "¿toca alguno?", ¿qué tan grave?). Umbrales 0,7 / 0,3; la banda media pregunta al estudiante. El código combina; Jev no decide solo.
3. **Lección**: registro con esquema (tipo hecho o juicio, enunciado, fuentes con `file_id` + `sha1`, `aprobado_por`, fecha, versión, estado, usos, aciertos). Checkpoint con comentario "después de la tarea N".
4. **Nueva tarea + borrador**: primero **pregunta** (Bjork: "en la tarea 2 el profe comentó algo sobre las referencias, ¿te acordás qué?"), después muestra la cita.
5. **Puerta de salida** (qué aviso llega): Ollama propone el aviso citando lecciones; Jev verifica contra los extractos (supported ≥ 0,8). Si no, escala a un modelo mayor y vuelve a verificar; si falla, no hay aviso o se pregunta. Tareas 1–2: Jev en **sombra**.
6. **Tres colores** en cada aviso: qué decidió el código, qué juzgó Jev (con su probabilidad), qué queda para el estudiante.
7. **Undo**: un error a propósito, restore en ~1 s; y el diff entre `/.sprite/checkpoints/vN/.../lecciones.md` y el archivo actual.

## Plan de pruebas (lo que Claude verifica)
**En cada entrega**: `tsc` sin errores, `node --test` en verde, LoC de src y test por separado, nada fuera del alcance, ningún secreto.

**Controles negativos (tienen que fallar, y fallan)**
- Aviso sin cita → bloqueado por código.
- Probabilidad NaN / ∞ / 1.3 de Jev → se vuelve pregunta, nunca "no aplica".
- Error de la API de Jev → se muestra, nunca se trata como "no".
- Cualquier intento de `upload/files/{id}/content` o DELETE en Box → bloqueado (la línea del manager) + 403 del gateway en vivo.
- Lección > 507 tokens → rechazada.
- Aviso que contiene texto de entregable redactado por el agente → bloqueado.
- Chequeo con todo en "skipped" → cuenta como fallo.

**De punta a punta sin red** (fakes): curso de demo de 4 tareas → lecciones esperadas, avisos esperados, log de sombra, métricas en JSON.

**En vivo** (requiere al humano): los 5 conectores responden (`/proof/connectors.json`); una ruta prohibida da 403; tiempo al primer token < 60 s o se parte la lectura; `prompt_eval_cached_count` > 0 en la segunda lectura; checkpoint + diff + restore; el Sprite despierta por URL; reconstrucción en un Sprite nuevo.

**Métricas** (`/proof`, con fallos): 1) comentarios anticipados (calibrar en tareas 1–2, sellar en 3–4, con intervalo); 2) avisos tarea 1 vs 4; 3) evocación del estudiante y brecha creer/recordar; 4) calibración de Jev sobre 30 comentarios etiquetados a mano; 5) cascada: enviados, escalados, silenciados; 6) costo y % de contexto; 7) controles negativos.

## Lo que solo puede hacer el humano (Abraham)
1. Aprobar en Silka las tareas `bulk-core` y `bulk-kv` (Silka exige aprobación humana por riesgo alto).
2. Datos: un curso propio **ya terminado** con comentarios reales del profe y permiso para usarlos. El profe va anonimizado en el demo público.
3. Cuentas y conectores en la org `abraham-solano-parrales`: Box (carpeta privada), Pinecone, Ollama Cloud, TypeSafe, Apify. Política de rutas de Box: solo `upload/files/content`, sin `upload/files/*/content`.
4. `fly auth login` y `sprite login`.
5. Etiquetar a mano 30 comentarios (general / solo esa tarea).
6. Grabar el video, publicar el post con @flydotio y enviar el formulario.
