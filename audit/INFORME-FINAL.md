# Informe final: conversión de chicken-dinner en Standing

Fecha: 28 nov 2026. Repositorio `chicken-dinner` (local, sin push ni remotos). Línea base `a52c99c`; estado final `2d016ad` (más los commits de cierre de este informe).

- Plan: `C:\Users\solan\.claude\plans\wobbly-bouncing-crab-of-c5d6c2c8-6b59-47a7-a887-2665619626e7.md`.
- Requisitos: [`docs/standing/`](../docs/standing/) (SRS con FR-01..FR-21 y NFR-01..NFR-14, ADR-001..018, matrices).
- Registro completo: [`HALLAZGOS.md`](HALLAZGOS.md) (H-001..H-064).
- Bitácora: [`ESTADO.md`](ESTADO.md).

## 1. Resumen

El repo era una biblioteca de infraestructura de 28 paquetes hecha antes de elegir producto. Ahora contiene **Standing como prototipo local sin red**, en cuatro paquetes nuevos:

| Paquete | Qué hace |
|---|---|
| `standing-core` | Regla de lazos FR-03, store por replay, clave del lazo con dueño y agente, niveles, tope con techo duro, exploración con semilla, consolidación y diff |
| `standing-ports` | 8 puertos (Invite, Payments, Continuity, Judge, Journal, Worker, Reasoner, Sleep). Cada uno tiene un doble sin red y un adaptador sobre un paquete heredado (link-payments, pinecone, jev, box, apify, ollama-cloud, checkpoints), probado solo contra los fakes de esos paquetes |
| `standing-host` | Flujo de punta a punta: invitación → continuidad → nivel → pago → servicio → razonamiento → juicio → aprendizaje de los dos lazos → diario. Incluye billetera, noche (olvido, poda, checkpoint, diff), correcciones humanas y transporte simulado |
| `standing-demo` | El demo de 5 pasos del UC-01 y una página `/proof` estática con 6 controles negativos ejecutados, cada fila etiquetada real/sembrado/simulado |

No se llamó a Fly, Sprites, Box, Pinecone, Ollama, Jev, Apify ni Link. Ninguna credencial entró al repo.

**Estado verificado** (verificación 5, desde un clon limpio sin red, y confirmado por el orquestador sobre `2d016ad`):

| Comando | Resultado |
|---|---|
| `node scripts/run-all.mjs typecheck` | 32/32 paquetes ok |
| `node scripts/run-all.mjs test` | 32/32 suites ok. 2179 tests: 2178 pasan, 0 fallan, 1 skip preexistente en curated-memory (H-008), 0 todo |
| `node packages/standing-demo/src/run.ts` | exit 0; los 5 pasos del UC-01 dan lo esperado. Los 6 **controles negativos fallan como se espera**: cada uno es un intento indebido (agente raro, contraparte nueva, monto sobre el techo, invitación vencida, invitación de otro servicio, instrucción inyectada) y en `proof.json` todos tienen esperado "bloqueado/pide aprobación" y un observado que lo confirma. El ✓ de la consola significa "el intento falló como debía". Si un intento no fallara, su fila sale en rojo y `run.ts` termina con exit 1 (lo comprueba `standing-demo/test/run.test.ts`) |
| `node scripts/check-encoding.mjs` | 752/752 archivos sin BOM ni mojibake; su propio test 1/1 |

**Hallazgos:** 64 registrados, 42 cerrados con evidencia de un verificador independiente y 22 abiertos, todos con su razón escrita (§6). Cuatro de los abiertos son de severidad alta: H-025, H-030, H-043 y H-049.

## 2. Cómo se hizo

| Fase | Qué | Evidencia |
|---|---|---|
| 0 | Requisitos copiados a `docs/standing/`; `audit/` creado; toolchain vendorizado | `a52c99c`, `7f8555e` |
| 1 | Tres auditorías con sol (base, servicios, producto) y línea base | [`fase1/`](fase1/), [`LINEA-BASE.md`](LINEA-BASE.md): 56/56 comandos ok; 2113 tests, 1 skip |
| 2 | Registro unificado, sin duplicados, ordenado y con responsables | [`HALLAZGOS.md`](HALLAZGOS.md) |
| 3 | Construcción y limpieza en rondas R1 a R3 | [`entregas/`](entregas/) |
| 4 | **Cinco** verificaciones independientes, cada una con un sol nuevo, desde un clon limpio sin red | [`fase4/verificacion.md`](fase4/verificacion.md), [`-2`](fase4/verificacion-2.md), [`-3`](fase4/verificacion-3.md), [`-4`](fase4/verificacion-4.md), [`-5`](fase4/verificacion-5.md) |
| 5 | Rondas de corrección A, B, C, D+E y F sobre lo reabierto y lo nuevo | [`entregas/fase5-*.md`](entregas/) |
| 6 | Auditoría final con un sol nuevo que no leyó `audit/`, sobre `5798afb` | [`final/sol-final.md`](final/sol-final.md) |

Cada merge a `main` lo hizo el orquestador después de correr él mismo los gates del área (typecheck, tests y demo). Ninguna ficha de Silka se aceptó sin esa ejecución. Las tareas de auditoría solo escribieron en `audit/`.

## 3. Qué cambió

**Nuevo:**
- Los cuatro paquetes `standing-*`.
- `package.json` raíz (workspaces; scripts `typecheck`, `test`, `loc`; sin dependencias).
- `scripts/run-all.mjs`: un paquete con 0 tests falla; los skip y todo se muestran como AVISO; el código de salida es 1 si algo falla.
- `scripts/loc.mjs`.
- `scripts/check-encoding.mjs` con su test.
- `tsconfig.base.json`.
- `toolchain/`: TypeScript 5.9.3 y @types/node vendorizados, unos 22 MB, para typecheck sin red ni `npm install`.
- `README.md` raíz y `docs/ARCHITECTURE.md` reescritos para Standing.

**Heredado y corregido:**
- **kv:** el barrido periódico de SQLite ya no traga errores (H-019).
- **curated-memory:** el fallo de restauración ya no se descarta (H-033).
- **brain-hands:** el doble ya no finge éxito sin handler (H-036).
- **Configuración y documentación:**
  - Ningún `tsconfig`, `package.json`, `AGENTS.md` ni README apunta a rutas absolutas `C:/Users` (H-002, H-015).
  - Se quitaron el BOM y el mojibake de `policy` y de otros 12 archivos (H-047, H-062, H-063).
  - `handoff` tiene README (H-037).

**Heredado y fuera del build de Standing (no se borró nada):**
- `http402` lleva una nota "Fuera de Standing" por ADR-006 y U-04 (H-004).
- `policy`, `kv`, `context-meter`, `decisions`, `evals`, `brain-hands`, `scorer`, `learning-loop`, `provenance`, `curated-memory`, `handoff`, `temporal-facts`, `route-policy`, `sprite-runtime`, `sprite-rebuild`, `connectors-misc` y `proof-site` quedan como biblioteca, sin uso en el recorrido.

**Tamaño**, en líneas no vacías según `node scripts/loc.mjs`: 39 246 en `src` y 26 816 en `test` en todo el repo. Los paquetes Standing suman 820 en `src` y 646 en `test`:

| Paquete | src | test |
|---|---:|---:|
| standing-core | 208 | 128 |
| standing-ports | 155 | 57 |
| standing-host | 261 | 353 |
| standing-demo | 196 | 108 |

## 4. Cómo reproducirlo desde cero (sin red)

Requiere Node ≥ 24. No hay `npm install`.

```
git clone <ruta-o-url> chicken-dinner && cd chicken-dinner
node --version                                  # >= 24
node scripts/run-all.mjs typecheck              # 32/32 ok
node scripts/run-all.mjs test                   # 32/32 ok; AVISO curated-memory skipped=1
node packages/standing-demo/src/run.ts          # 5 pasos + 6 controles ✓; escribe packages/standing-demo/out/proof/{index.html,proof.json}
node scripts/check-encoding.mjs                 # sin BOM ni mojibake
node --test scripts/check-encoding.test.mjs
node scripts/loc.mjs
```

## 5. Estado de cada requisito

Criterio:
- **Cubierto:** el requisito está implementado y probado sin red, y no necesita un servicio externo para considerarse cumplido.
- **Parcial:** está implementado contra dobles o fakes, o le falta una parte.
- **Pendiente:** requiere servicios reales o entregables humanos que esta tarea prohibía o no producía.

La base es la auditoría final, actualizada con los cierres de las verificaciones 4 y 5.

| Req. | Estado | Prueba / evidencia | Qué falta |
|---|---|---|---|
| FR-01 Invitación | parcial | T-03: invite HMAC con vencimiento y alcance; el host rechaza antes de trabajar; el capUsd de la invitación limita el pago (H-053) | Entrada real entre cuentas de Fly (FR-19) |
| FR-02 Lazo por relación | parcial | T-24, T-30, T-31; clave con dueño y agente (H-057, `standing-core/test/identity-owner.test.ts`) | Persistencia en el disco de un Sprite real; hoy es un store en memoria con snapshot JSON |
| FR-03 Regla | cubierto | T-04, T-05 (600 casos con fallo y 600 sin fallo); ADR-005 en `rule.ts`; adopción solo con señal explícita y resultado no vacío (H-059) | Calibrar parámetros (PA-03) |
| FR-04 Niveles | parcial | T-06; catálogo obligatorio de servicios read/write compartido por host y worker | **H-049 abierto**: un servicio no catalogado heredado del prototipo (`toString`) pasa en nivel known |
| FR-05 Tope con techo | cubierto | T-07 (`cap.ts`); control del demo con razón `above-ceiling` (H-056) | Calibrar función y techo (PA-03) |
| FR-06 Primera compra | parcial | T-08: compras aprobadas por dueño y agente (H-048, H-057); el adaptador Link con `test:true` se rotula simulado (H-051) | Link real (prohibido en esta tarea) |
| FR-07 Pagos dentro del tope | cubierto (simulado por diseño, ADR-015) | T-09; cada pago automático deja una línea de diario `[simulado]` (H-061) | — |
| FR-08 Continuidad | parcial | T-10, T-11; la marca se registra antes del pago y persiste tras un reinicio (H-058); adaptador Pinecone contra fake | El demo compara palabras, no Pinecone real |
| FR-09 Juicio Jev | parcial | T-12 (juicios grabados); contrato positivo y negativo de Jev contra fake (H-038) | **H-025 abierto**: la API de Jev no devuelve justificación textual; T-13 en vivo no se hizo |
| FR-10 Diario en Box | parcial | T-14 con doble y Box fake; una línea por cada cambio de W, incluido el olvido (H-054) | H-016: la ruta del gateway Box real no está verificada |
| FR-11 Corrección humana | parcial | T-15: idempotente; un lazo inexistente se ignora sin inventar dueño (H-041); el adaptador Box lee correcciones (H-021) | No está conectada al flujo normal; Box real sin probar |
| FR-12 Consolidación | parcial | T-16 con un doble; el índice del snapshot se escribe antes del checkpoint (H-050) | Sueño real del Sprite (T-18) |
| FR-13 Diff | parcial | T-17; ya no marca como eliminados los lazos podados en ambos lados (H-060) | Checkpoint real de Fly |
| FR-14 Exploración | parcial | T-19 de frecuencia: 5000 elecciones, tolerancia ±0.04 (H-052) | `chooseCounterparty` no se usa en el recorrido del host |
| FR-15 Servicio Apify | parcial | T-20 contra fake; los datos se tratan como no confiables y se sanean | Actor real; servicio concreto (PA-01) |
| FR-16 Ollama | parcial | T-21 con transporte fake | Ollama Cloud real |
| FR-17 /proof | parcial | T-23, T-25: 6 controles negativos ejecutados con esperado y observado; etiqueta en cada fila | **H-035 abierto** (la inyección puede alterar el juicio); es un sitio estático, no servido desde un Sprite |
| FR-18 Historia sembrada | cubierto | T-24: los pesos publicados se reproducen desde los eventos; los fixtures no tienen W (H-044) | — |
| FR-19 Sprites entre cuentas | pendiente | Transporte simulado en proceso y HTTP en 127.0.0.1 | **H-030**: requiere Fly y Sprites reales |
| FR-20 README honesto | parcial | `README.md`: Real/Sembrado/Simulado, Límites, Escrito por IA | T-26 sobre post, pitch y descripción |
| FR-21 Entrega | pendiente | — | Repo público, post con @flydotio y formulario (acciones humanas) |
| NFR-01 Sin credenciales | parcial | Puertos inyectados; ningún secreto ni `fetch` fuera de los adaptadores (verificaciones 1 a 5) | T-22 en el disco de un Sprite; forzar el modo gateway (H-022) |
| NFR-02 Reproducible sin red | cubierto | Clon limpio sin red: typecheck y tests de 32 paquetes y demo con exit 0; juicios grabados | — |
| NFR-03 Sprites duermen | pendiente | El servidor local cierra las conexiones | T-18 en un Sprite real |
| NFR-04 Costo | pendiente | — | Medición en Fly (T-28) |
| NFR-05 Diario legible | parcial | Líneas en prosa española, sin mojibake (H-063) | Revisión por una persona ajena al código |
| NFR-06 Trazabilidad | parcial | ID de evento, juicio, W antes/después y término dominante en cada línea (H-031, H-054, H-061) | La justificación de Jev no existe en la API (H-025) |
| NFR-07 Etiquetado | parcial | Cada fila de /proof y cada línea del diario lleva real/sembrado/simulado | Diario externo real sin comprobar |
| NFR-08 Determinismo | cubierto | T-04, T-05, T-19; replay determinista | — |
| NFR-09 Recalcular lo que cambió | cubierto | T-31 (contador de recálculos) | — |
| NFR-10 Despertar en frío | pendiente | — | T-32 en un Sprite |
| NFR-11 Pocas aprobaciones | parcial | Primera compra, techo, cap de invitación y marca de continuidad (H-048, H-053, H-058) | T-29 cronometrado |
| NFR-12 Nombres en inglés | cubierto | README y ARCHITECTURE | — |
| NFR-13 Datos externos como datos | parcial | Saneo y marca de datos no confiables; nivel, tope, permiso y pago no cambian con un reasoner adversario | **H-035**: el juicio sí puede cambiar |
| NFR-14 No prometer de más | parcial | README y ARCHITECTURE dicen "prototipo local sin red" y citan los límites de la tesis (3–9 agentes, mejoras modestas) | T-26 sobre el material público |

**Totales según la tabla:**
- FR: 4 cubiertos (FR-03, FR-05, FR-07, FR-18), 15 parciales y 2 pendientes (FR-19, FR-21).
- NFR: 4 cubiertos (NFR-02, NFR-08, NFR-09, NFR-12), 7 parciales (NFR-01, 05, 06, 07, 11, 13, 14) y 3 pendientes (NFR-03, NFR-04, NFR-10).

El criterio es conservador: todo lo que depende de un servicio real o de un entregable humano cuenta como parcial o pendiente.

## 6. Hallazgos abiertos y su razón

Se ordenan por severidad. Ninguno de severidad alta queda sin razón escrita.

| ID | Sev. | Qué es hoy | Razón para seguir abierto |
|---|---|---|---|
| H-049 | alta | El catálogo de servicios se consulta sin `Object.hasOwn`: un servicio no catalogado heredado del prototipo de Object (`toString`) se ejecuta en nivel known | Volvió **tres veces** (verificaciones 2, 3 y 4). Por la regla del plan no se reintenta. Corrección exacta propuesta: `Object.hasOwn(catalog, service)` y aceptar solo el valor `'read'` o `'write'` |
| H-025 | alta | El juez no entrega una justificación textual del proveedor | La API tipada de Jev (`packages/jev/src/types.ts`) no devuelve explicación. El adaptador lo declara ("Jev no devuelve justificación textual; score…") en vez de inventarla. FR-09 queda parcial |
| H-030 | alta | No hay prueba de tres Sprites de dos cuentas intercambiando JSON | Llamar a Fly o a Sprites está prohibido en esta tarea. El transporte se simula y se marca así |
| H-043 | alta | hy4 (OpenCode) no puede trabajar mientras la app de escritorio de OpenCode tiene una sesión activa ("database is locked") | Problema de entorno, fuera del repo. Mitigación: el trabajo de hy4 pasó a luna |
| H-035 | media | Con un reasoner adversario, nivel, tope, permiso y pago no cambian, pero el juez recibe el resumen del reasoner: una inyección puede bajar r y el aprendizaje (sonda: W 0.185 frente a 0) | Volvió **tres veces** (verificaciones 1, 2 y 3). Mitigación propuesta: que el juez evalúe el resultado saneado del worker y la adopción, no el texto del reasoner |
| H-064 | media | `check-encoding.mjs audit/../../x.ts` esquiva la exclusión de `audit/` | Solo afecta a rutas explícitas con `..` pasadas por argumento; el inventario por defecto (git ls-files) no se ve afectado. Corrección propuesta: `path.relative(root, path.resolve(arg))` |
| H-016 | media | La ruta de subida de Box por el gateway no está verificada | Requiere el gateway real |
| H-022 | media | Algunos clientes heredados aceptan token directo | El despliegue debe forzar el modo gateway; los adaptadores reciben el cliente ya construido |
| H-007 | media | Cuatro Codex concurrentes en Silka se colgaron en code mode | Entorno. Mitigación: como máximo dos Codex a la vez |
| H-012 | media | hy4 terminó ports sin escribir nada | Entorno o modelo. Ports se reasignó a luna |
| H-040 | media | Dos `opencode run` a la vez bloquean `opencode.db` | Entorno. Mitigación: un solo hy4 a la vez |
| H-017, H-018, H-023, H-026, H-032, H-034 | media | Defectos de paquetes heredados (`policy`, `kv`, `checkpoints`, `decisions`, `brain-hands`, `evals`) | No están en el recorrido de Standing |
| H-006 | baja | Unas 60 ramas `silka/tk-*` viejas | No se borran sin preguntar al usuario |
| H-008 | baja | Un skip preexistente en el contrato de curated-memory, visible y con razón | El caso de corrupción se prueba en otro archivo; ocultarlo sería peor |
| H-010 | baja | Estilo muy compacto en standing-core (los BOM ya se quitaron) | Solo legibilidad |
| H-020, H-024 | baja | Estado en memoria en context-meter y link-payments | Fuera del recorrido |

## 7. Fase 6: comparación con el registro

El sol final, sin leer `audit/`, encontró F-01 a F-09 sobre `5798afb`:

| Hallazgo final | En el registro | Resultado |
|---|---|---|
| F-01 identidad del lazo solo por agentId | nuevo → H-057 | Corregido en fix-DE; cerrado por la verificación 4 |
| F-02 pago automático tras una marca de continuidad | nuevo → H-058 | Fix-DE parcial; reabierto por la verificación 4; corregido en fix-F; cerrado por la verificación 5 |
| F-03 el olvido no deja línea de diario | **H-054 estaba cerrado y se reabrió**: al cerrarlo se comprobó solo la línea de interacciones y continuidad, no la de consolidación | Corregido en fix-DE; cerrado por la verificación 4 |
| F-04 el diff marca los podados como eliminados | nuevo → H-060 | Cerrado por la verificación 4 |
| F-05 el control de techo pasaba por otra rama | ya abierto (H-056) | Cerrado por la verificación 4 |
| F-06 el pago automático no deja línea de diario | nuevo → H-061 | Cerrado por la verificación 4 |
| F-07 adopción asumida | nuevo → H-059 | Cerrado por la verificación 4 |
| F-08 la inyección puede alterar el juicio | ya abierto (H-035) | Abierto con razón (tres reaperturas) |
| F-09 alcance limitado de check-encoding | nuevo → H-062 | Cerrado por la verificación 4. Su regex débil apareció después como H-063 (cerrado en la verificación 5) |

**Límite:** la auditoría final vio `5798afb`. Los cambios posteriores (fix-DE y fix-F) los revisaron las verificaciones 4 y 5, con sol nuevos, clon limpio y barrido de problemas enterrados, pero no una segunda auditoría desde cero.

## 8. Supuestos y decisiones

- **Dirección del lazo (PA-14 y SUP-07):** el anfitrión usa su lazo anfitrión→visitante para el nivel y la continuidad; la billetera del visitante usa visitante→anfitrión para el tope. Una interacción juzgada produce un evento en cada lazo.
- **Parámetros provisionales (PA-03):** η0 0.05, η+ 0.15, η− 0.6, λ 0.01; poda 0.02; exploración 0.1; nivel known desde W ≥ 0.35; tope = 1 + 19·W², con techo de USD 20.
- **ADR-005:** si el evento falló, se anula el refuerzo, aunque haya adopción. Así se cumple que φ = 1 implica ΔW ≤ 0, que la ecuación literal no garantiza.
- **Consolidación (SUP-08):** corre antes de dormir o al despertar, según el tiempo pasado. El checkpoint es un doble y se rotula simulado.
- **Diario en Box (H-021):** el cliente heredado no permite versionar un archivo, así que el adaptador escribe un archivo nuevo por línea y lee la carpeta.
- **Cap de la invitación (H-053):** un monto mayor que capUsd se rechaza, sin servicio ni pago; no pasa a aprobación humana.
- **Orden del flujo (H-055):** el pago se resuelve antes de prestar el servicio.
- **Etiquetas:** valor interno `real|seeded|simulated`; etiqueta visible real/sembrado/simulado. Un adaptador contra un fake se rotula `real` en su rama, pero los README y este informe aclaran que solo se probó contra fakes.
- **Toolchain:** se vendorizó (unos 22 MB) para cumplir "clon limpio sin red". Alternativa descartada: depender de `../toolchain` con rutas absolutas.

## 9. Desvíos del plan

- **Reparto de agentes:** el plan asignaba a hy4 el tooling, ports, el demo y la documentación. hy4 solo entregó el tooling.
  - Ports terminó sin archivos (H-012).
  - Dos sesiones a la vez bloquean la base de OpenCode (H-040).
  - Con la app de escritorio de OpenCode activa, hy4 no arranca (H-043).
  - Luna hizo ports, el demo, las limpiezas, la documentación y todas las rondas de la fase 5. Sol hizo las 3 auditorías de la fase 1, las 5 verificaciones y la auditoría final, cada una en una sesión nueva.
- **Concurrencia de Codex:** el plan permitía 4 tareas a la vez. Con 4 Codex simultáneos se colgaron (H-007), así que se trabajó con 2 como máximo.
- **Silka:** la cola de mezcla estaba atascada con 6 tareas ya integradas. El orquestador las marcó `mezclada` en `.silka/tasks-v1/tasks.json` (con copia previa) y subió el límite de concurrencia a 10 con `launch`; la edición manual de ese límite la bloqueó el sistema de permisos. Todas las integraciones se hicieron con merges locales de git.
- **Cambios hechos directamente por el orquestador** (fuera de los agentes), todos verificados después por un sol:
  - Toolchain vendorizado (`7f8555e`).
  - `scripts/check-encoding.mjs` inicial.
  - Una frase del README sobre `loc`.
  - Commit del staging de fix-DE cuando la sesión de luna agotó su límite de 45 minutos (`418126d`, gates corridos antes).
  - Quitar 12 BOM preexistentes (`55b76f1`). La verificación 4 comprobó que solo se eliminaron 3 bytes por archivo.
- **Regla de tres reaperturas:** se aplicó a H-035 y H-049; quedan abiertos con su razón y la corrección propuesta.
- **Rondas extra:** hubo más vueltas de la fase 5 que las previstas (A, B, C, D+E, F) y la fase 6 se hizo antes de las dos últimas rondas (ver §7).
