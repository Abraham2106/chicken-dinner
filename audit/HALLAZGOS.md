# Registro de hallazgos

Formato: `H-xxx | severidad | área | descripción | evidencia | requisito | estado | responsable | razón`.

Estados: abierto, asignado, resuelto-por-verificar, cerrado, reabierto.
Severidad: alta (impide construir, probar o cumplir un requisito Must), media, baja.

## Sembrados en el paso 0 (observados por el orquestador antes de la fase 1)

| ID | Sev. | Área | Descripción | Evidencia | Req. | Estado | Resp. | Razón |
|---|---|---|---|---|---|---|---|---|
| H-001 | alta | tooling | No hay `package.json` raíz: ni workspaces ni un comando que corra typecheck y test de todos los paquetes | `ls` en la raíz: solo `AGENTS.md docs/ packages/`; `cat package.json` → No such file | NFR-02, FR-21 | resuelto-por-verificar | hy4 (tk-aee61e7b) | Integrado en 92084f8. Evidencia del orquestador en el worktree: run-all test exit 0 (28 ok, AVISO curated-memory skipped=1), run-all typecheck exit 0 (28 ok) |
| H-002 | alta | tooling | El toolchain (tsc, @types/node) está fuera del repo, en `../toolchain`, y los tsconfig y scripts usan rutas absolutas de Windows; un clon limpio no puede hacer typecheck | `packages/core/package.json` script typecheck: `node C:/Users/solan/.../toolchain/node_modules/typescript/bin/tsc` | NFR-02 | resuelto-por-verificar | orquestador (7f8555e: toolchain vendorizado) + hy4 (tk-aee61e7b: tsconfig.base con typeRoots relativo, 0 rutas C:/Users en packages) | Falta comprobarlo desde un clon limpio (fase 4) |
| H-003 | media | docs | `docs/ARCHITECTURE.md` describe otro producto (vcs de documentos, meta de 30 000 LoC, vitest, paquetes que no existen) | `docs/ARCHITECTURE.md` líneas 1-40 | FR-20, NFR-14 | asignado | hy4 (docs) | — |
| H-004 | media | alcance | El paquete `http402` (pagos x402) choca con U-04 y ADR-006 | `packages/http402/` | ADR-006, U-04 | asignado | hy4 (docs: marcarlo fuera de Standing) | No se borra sin preguntar al usuario |
| H-005 | alta | producto | No existe lógica de producto de Standing: regla de lazos, niveles, tope, diario, continuidad, consolidación ni demo | `ls packages/` sin paquete standing-* | FR-01..FR-21 | asignado | luna (standing-core), hy4 (standing-ports), luna (standing-host), hy4 (standing-demo) | — |
| H-006 | baja | repo | Unas 60 ramas `silka/tk-*` viejas siguen en el repo local | `git branch` | — | abierto | orquestador | No se borran sin preguntar al usuario |
| H-007 | media | orquestación | Con 4 sesiones Codex concurrentes, todas las celdas de code mode (exec/js) quedaron en "Script running" y las 4 tareas terminaron sin trabajo (verificacion_fallida). Con 1 sola sesión funcionan | ~/.codex/sessions/2026/11/28/rollout-*-91f0-7820*.jsonl: outputs "Script running with cell ID n ... Wall time 31 s" repetidos; mensaje final "las llamadas a la terminal quedaron bloqueadas incluso para comandos simples" | — | abierto | orquestador | Mitigación: como máximo 1-2 Codex a la vez; tareas relanzadas (core-2) |
| H-008 | baja | tests | curated-memory tiene 1 test skipped preexistente | run-all test: AVISO curated-memory skipped=1; LINEA-BASE: curated-memory 60 59 0 1 | — | abierto | — | Se revisa en fase 1 (sol producto) |
| H-009 | baja | standing-core | Etiquetas de origen en inglés (`[real]`, `[seeded]`, `[simulated]`) en las líneas de diario, mientras el SRS y los puertos usan real/sembrado/simulado | packages/standing-core/src/journal-line.ts: `const origin = \`[${event.origin}]\`` | NFR-07 | abierto | hy4 (standing-demo: mapear a etiqueta en español al mostrar) | — |
| H-010 | baja | standing-core | Estilo muy compacto (varias sentencias por línea) y BOM al inicio de cada archivo; dificulta la lectura humana del núcleo | packages/standing-core/src/store.ts, cap.ts: funciones enteras en una línea; primer byte U+FEFF | NFR-05 (legibilidad) | abierto | — | Baja prioridad; no afecta comportamiento. Se reconsidera si sobra tiempo |
| H-011 | baja | standing-core | La prueba de propiedad T-05 solo genera casos con failed=1; no cubre el rango [0,1] para interacciones sin fallo | packages/standing-core/test/rule.test.ts: `interaction(String(i), { ..., failed: 1 })` | FR-03, T-05 | abierto | — | Se reasigna en la siguiente ronda de fase 3 |
