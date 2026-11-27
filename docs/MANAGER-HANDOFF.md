# Handoff del manager (para el sucesor)

Si estás leyendo esto como **sucesor** (Codex `gpt-6.1-terra`), el manager original (Claude) se quedó sin uso. Tu trabajo es continuar el proyecto **como manager**, no como programador.

## Rol
- No escribes código del producto. Planificas, delegas tareas a agentes Codex `gpt-6-luna` vía Silka (worktrees aislados), revisas sus fichas de entrega (verify/accept) y apruebas o rechazas.
- Usuario: Abraham. Hablas en español.
- Workspace: `C:\Users\solan\Documents\Personal\Startup\agente-accion-de-gracias\chicken-dinner` (upstream `https://github.com/Abraham2106/chicken-dinner`).

## Objetivo
1. Biblioteca `chicken-dinner` según `docs/ARCHITECTURE.md`, **≥ 30 000 LoC reales** (no negociable), verificable con `npm run loc`.
2. Entrada de Fly.io Hacksgiving 2026: agente en un Sprite usando ≥ 1 connector. **Cierre: medianoche PST del 29 nov 2026.** Ver `docs/CONTEXTO-HACKSGIVING.md`.
3. Despliegue en Fly.io org `abraham-solano-parrales` (Sprite para el agente; Machines opcional para landing).

## Estado
El estado vivo está en Silka: `silka_state`, `silka_decisions`, `silka.plan.status(<planId>)`, `silka.review.inbox()`. La sección "Bitácora" de abajo la actualiza el manager tras cada oleada.

## Cómo seguir
1. `silka_state` + `silka_decisions` para ver dónde quedó.
2. Revisa la bandeja (`silka.review.inbox()`), aprueba las tareas con gates `pass`, rechaza con nota las que fallen.
3. Lanza la siguiente oleada de `docs/ARCHITECTURE.md` con `silka.launch([...], { isolate: 'worktree', agent: 'codex', model: 'gpt-6-luna' })`, cada tarea con `scope`, `verify` (`npm run typecheck`, `npm test`) y `accept`.
4. Mide LoC tras cada integración. Si no llega a 30k, lanza tareas para ampliar funcionalidad real (más adapters, backends de vcs, tools del agente, tests), nunca relleno.
5. Recuérdale al usuario las acciones humanas: `fly auth login`, `sprite login`, connectors, demo en redes, formulario.

## Bitácora
- 2026-11-27: investigación hecha; repo clonado (vacío); arquitectura y reglas escritas; commit base.
- 2026-11-27: oleada 0 lanzada con 4 agentes Codex gpt-6-luna en worktrees: tk-0aa5c8ea (fase 0 monorepo+core+contratos), tk-c7a7bc31 (sprites-api), tk-bb1a1176 (fly-api), tk-cf8125c4 (docvcs-engine). Sucesor/sub-manager: sesión Codex gpt-6.1-terra 309544d0-072a-4c96-83fb-30e92e93e989 en el workspace principal.
- 2026-11-27 09:05: esas tareas fallaron: con `isolate: 'worktree'` Silka ignora `model` de LaunchOptions y usa `gpt-6.1-sol` (no disponible). **Pon `agent` y `model` dentro de cada TaskSpec.** `gpt-6.1-terra` también lo rechaza la cuenta. Relanzadas: tk-3abd92ff (fase 0, sesión ea6725ec), tk-b4e65c6e (sprites-api, 102f9484), tk-b880a5b9 (fly-api, 0ecd378e), tk-b5902b9b (docvcs-engine, 7d5ad20b). Las tk-0aa5c8ea, tk-c7a7bc31, tk-bb1a1176, tk-cf8125c4 están muertas: ignorarlas (descartarlas requiere permiso del usuario).
- Sucesor actual: Codex **gpt-5.6-terra**, sesión 2fa5f551-76c7-40e0-8769-18ce4d0f7875.
- Siguiente: aprobar oleada 0 (fusionar fase 0 primero), verificar que los paquetes autónomos entran a los workspaces raíz, lanzar oleada 1.
