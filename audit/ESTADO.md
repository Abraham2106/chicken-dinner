# Estado de la conversión a Standing

Plan: `C:\Users\solan\.claude\plans\wobbly-bouncing-crab-of-c5d6c2c8-6b59-47a7-a887-2665619626e7.md`.
Requisitos: `docs/standing/` (copia de `../idea/`).

Agentes: sol = codex/gpt-6-sol · luna = codex/gpt-6-luna · hy4 = opencode/opencode/hy4-flash-free.
Para ver el estado de las tareas: `.silka/tasks-v1/tasks.json` (campo `state`). `silka.status` pide el sessionId, no el id de la tarea. Los planes de lanzamiento están en `.silka/plan-*.json`.

## Fase actual

**Cerrado.** Las fases 0 a 6 están completas. Entregables: audit/INFORME-FINAL.md y ESTADO.md en la raíz.

- Verificaciones independientes: audit/fase4/verificacion.md, -2, -3, -4 y -5 (cada una con un sol nuevo y un clon limpio sin red).
- Auditoría final sin leer audit/: audit/final/sol-final.md (sobre 5798afb). Sus hallazgos se mapearon al registro en INFORME-FINAL §7.
- Registro: 64 hallazgos, 42 cerrados y 22 abiertos, todos con razón escrita. Los de severidad alta abiertos son H-025, H-030, H-043 y H-049.
- Estado final verificado: typecheck 32/32; 2179 tests (2178 pasan, 1 skip preexistente); demo exit 0; check-encoding sin BOM ni mojibake.

## Tareas en vuelo

Ninguna.

## Integrado en main

| Commit | Qué | Gates del orquestador |
|---|---|---|
| a52c99c | paso 0 | — |
| 7f8555e | toolchain vendorizado | tsc --version 5.9.3 |
| 92084f8 | tooling-raiz (hy4) | run-all test exit 0; typecheck 28/28 |
| fb0f3ed | standing-core (luna) | tsc ok; 12/12 |
| d3b4664 | standing-ports (luna) | tsc ok; 15/15 |
| 1244a3e, a728ef2, de4c6fb | auditorías fase 1 (sol) | solo agregan audit/fase1/*.md |
| ae355d7 | standing-host (luna) | tsc ok; 10/10 |
| 300fcf5, 6fd3603 | standing-demo + demo-fix (luna) | tests 3/3; run.ts exit 0 |
| 89666b7 | core-ports-fix (luna) | core 13, ports 15, host 12 |
| 16a6884 | limpieza-codigo (luna) | kv 183, curated-memory 61 (1 skip preexistente), brain-hands 61 |
| f4ea9a2 | docs-standing (luna) | check-encoding ok |
| 05222b7 | limpieza-docs-2 (luna) | check-encoding 70/70; loc ok |

## Bitácora

- Paso 0 (a52c99c): `docs/standing` y `audit/` creados.
- Línea base (`audit/LINEA-BASE.md`, sobre a52c99c): 56 de 56 comandos con exit 0; 2113 tests, 1 skipped (curated-memory).
- Silka atascada:
  - (a) La cola de mezcla reintentaba 6 tareas ya integradas; se marcaron `mezclada` (copia previa en el scratchpad: `tasks.json.bak`).
  - (b) 6 tareas viejas en `reparando` ocupaban los cupos; el límite se subió a 10 con `launch(..., {maxConcurrentTasks:10})`.
- H-007: 4 Codex concurrentes se colgaron; ahora como máximo 2.
- H-012: hy4 falló en ports; se reasignó a luna.
- H-013: el preámbulo bloqueó una auditoría; se corrigió y se relanzó.
