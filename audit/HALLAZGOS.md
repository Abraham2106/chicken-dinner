# Registro de hallazgos

Formato: `H-xxx | severidad | área | descripción | evidencia | requisito | estado | responsable | razón`.

Estados: abierto, asignado, resuelto-por-verificar, cerrado, reabierto.
Severidad: alta (impide construir, probar o cumplir un requisito Must), media, baja.

## Sembrados en el paso 0 (observados por el orquestador antes de la fase 1)

| ID | Sev. | Área | Descripción | Evidencia | Req. | Estado | Resp. | Razón |
|---|---|---|---|---|---|---|---|---|
| H-001 | alta | tooling | No hay `package.json` raíz: ni workspaces ni un comando que corra typecheck y test de todos los paquetes | `ls` en la raíz: solo `AGENTS.md docs/ packages/`; `cat package.json` → No such file | NFR-02, FR-21 | abierto | — | — |
| H-002 | alta | tooling | El toolchain (tsc, @types/node) está fuera del repo, en `../toolchain`, y los tsconfig y scripts usan rutas absolutas de Windows; un clon limpio no puede hacer typecheck | `packages/core/package.json` script typecheck: `node C:/Users/solan/.../toolchain/node_modules/typescript/bin/tsc` | NFR-02 | abierto | — | — |
| H-003 | media | docs | `docs/ARCHITECTURE.md` describe otro producto (vcs de documentos, meta de 30 000 LoC, vitest, paquetes que no existen) | `docs/ARCHITECTURE.md` líneas 1-40 | FR-20, NFR-14 | abierto | — | — |
| H-004 | media | alcance | El paquete `http402` (pagos x402) choca con U-04 y ADR-006 | `packages/http402/` | ADR-006, U-04 | abierto | — | — |
| H-005 | alta | producto | No existe lógica de producto de Standing: regla de lazos, niveles, tope, diario, continuidad, consolidación ni demo | `ls packages/` sin paquete standing-* | FR-01..FR-21 | abierto | — | — |
| H-006 | baja | repo | Unas 60 ramas `silka/tk-*` viejas siguen en el repo local | `git branch` | — | abierto | orquestador | No se borran sin preguntar al usuario |
