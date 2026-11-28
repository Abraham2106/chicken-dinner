# Estado de la conversión a Standing

Plan: `C:\Users\solan\.claude\plans\wobbly-bouncing-crab-of-c5d6c2c8-6b59-47a7-a887-2665619626e7.md`.
Requisitos: `docs/standing/` (copia de `../idea/`).

Agentes: sol = codex/gpt-6-sol · luna = codex/gpt-6-luna · hy4 = opencode/opencode/hy4-flash-free.
Para ver el estado de las tareas: `.silka/tasks-v1/tasks.json` (campo `state`). `silka.status` pide el sessionId, no el id de la tarea. Los planes de lanzamiento están en `.silka/plan-*.json`.

## Fase actual

- Fase 1 cerrada: `audit/fase1/{base,servicios,producto}.md`, `audit/LINEA-BASE.md`.
- Fase 2 cerrada: registro unificado en `audit/HALLAZGOS.md` (H-001 a H-039), cada hallazgo con responsable o razón.
- Fase 3 en ronda R1.

## Tareas en vuelo

| Tarea Silka | Agente | Qué | Estado |
|---|---|---|---|
| tk-1618201f | luna | standing-host | lanzada |
| tk-69b91e6c | hy4 | limpieza-docs (H-014, H-015, H-037) | lanzada |
| tk-05dd67f3 | hy4 | limpieza-codigo (H-019, H-033, H-036) | lanzada |

Siguiente: R2, con core-ports-fix (luna) y standing-demo (hy4) cuando host esté en main. Después R3 (docs Standing, hy4), fase 4 (sol de verificación nuevo), fase 6 (sol final nuevo).

## Integrado en main

| Commit | Qué | Gates del orquestador |
|---|---|---|
| a52c99c | paso 0 | — |
| 7f8555e | toolchain vendorizado | tsc --version 5.9.3 |
| 92084f8 | tooling-raiz (hy4) | run-all test exit 0; typecheck 28/28 |
| fb0f3ed | standing-core (luna) | tsc ok; 12/12 |
| d3b4664 | standing-ports (luna) | tsc ok; 15/15 |
| 1244a3e, a728ef2, de4c6fb | auditorías fase 1 (sol) | solo agregan audit/fase1/*.md |

## Bitácora

- Paso 0 (a52c99c): `docs/standing` y `audit/` creados.
- Línea base (`audit/LINEA-BASE.md`, sobre a52c99c): 56 de 56 comandos con exit 0; 2113 tests, 1 skipped (curated-memory).
- Silka atascada:
  - (a) La cola de mezcla reintentaba 6 tareas ya integradas; se marcaron `mezclada` (copia previa en el scratchpad: `tasks.json.bak`).
  - (b) 6 tareas viejas en `reparando` ocupaban los cupos; el límite se subió a 10 con `launch(..., {maxConcurrentTasks:10})`.
- H-007: 4 Codex concurrentes se colgaron; ahora como máximo 2.
- H-012: hy4 falló en ports; se reasignó a luna.
- H-013: el preámbulo bloqueó una auditoría; se corrigió y se relanzó.
