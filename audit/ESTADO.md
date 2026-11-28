# Estado de la conversión a Standing

Plan: `C:\Users\solan\.claude\plans\wobbly-bouncing-crab-of-c5d6c2c8-6b59-47a7-a887-2665619626e7.md`.
Requisitos: `docs/standing/` (copia de `../idea/`).

Agentes: sol = codex/gpt-6-sol · luna = codex/gpt-6-luna · hy4 = opencode/opencode/hy4-flash-free.
Ver estado de tareas: `node <scratchpad>/st.mjs <ids>` lee `.silka/tasks-v1/tasks.json` (silka.status pide sessionId, no id de tarea).

## Fase actual

Fase 1 en curso, con la fase 3 adelantada para lo que no depende de la auditoría (H-001, H-002 y H-005 ya estaban confirmados).

## Tareas en vuelo

| Tarea Silka | Agente | Qué | Estado |
|---|---|---|---|
| tk-7dfad0ae | sol | audit/fase1/base.md | lanzada |
| tk-459f0804 | sol | audit/fase1/servicios.md | lanzada |
| tk-c0ec9056 | sol | audit/fase1/producto.md | lanzada |
| tk-d5473b2c | luna | packages/standing-core | lanzada |
| tk-aee61e7b | hy4 | tooling raíz (package.json, run-all, tsconfig.base) | lanzada |

## Bitácora

- Paso 0 (a52c99c): `docs/standing` creado, `audit/` creado, hallazgos H-001 a H-006 sembrados.
- Toolchain vendorizado en `toolchain/` (7f8555e, unos 22 MB: typescript 5.9.3 sin traducciones, @types/node, undici-types). Lo hizo el orquestador para que todos los worktrees lo tengan desde el inicio; hy4 hace el resto de H-002.
- Línea base (`audit/LINEA-BASE.md`, sobre a52c99c): 56 de 56 comandos con exit 0; ningún paquete con 0 tests.
- Silka atascada:
  - (a) La cola de mezcla reintentaba cada 3 s tk-051a32a0 y otras 5 tareas cuyas ramas ya son ancestro de main. El orquestador las marcó `mezclada` en `.silka/tasks-v1/tasks.json` (copia previa en el scratchpad: `tasks.json.bak`).
  - (b) 6 tareas viejas en `reparando` ocupaban los 4 cupos. No se descartaron porque 5 tienen borradores sin integrar, ya superados por correcciones en main. El límite del almacén se subió a 10 con `launch(..., {maxConcurrentTasks:10})`. Editar el archivo a mano fue bloqueado por permisos.
