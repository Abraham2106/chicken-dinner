# Standing

Standing está diseñado como una capa de confianza aprendida para agentes de dueños distintos en Fly.io Sprites. Esta versión es un prototipo local sin red; cada relación acumula su propio límite de gasto, permisos y comprobación de continuidad a partir de su historia.

> “Today you approve every payment your agent makes, forever. With Standing you approve the first one. Trust grows with every good interaction, and shrinks the moment something goes wrong.”

## Reproducir sin red

Requiere Node.js 24 o posterior. El toolchain está incluido en `toolchain/`; estos comandos no instalan ni descargan paquetes:

```sh
git clone <url-del-repositorio>
cd chicken-dinner
node --version
node scripts/run-all.mjs typecheck
node scripts/run-all.mjs test
node packages/standing-demo/src/run.ts
```

La demo guarda `/proof` como sitio estático en `packages/standing-demo/out/proof/index.html`, junto a `proof.json`. `node scripts/run-all.mjs test` y `typecheck` recorren todos los paquetes del repositorio. `npm run loc` (`node scripts/loc.mjs`) cuenta líneas no vacías de `src` y `test` por paquete; `node scripts/check-encoding.mjs` comprueba que no haya BOM ni mojibake.

## Evidencia por pieza

| Pieza | Estado | Qué se ejecuta o qué evidencia hay |
|---|---|---|
| Regla de lazo, replay, niveles, topes, controles negativos y consolidación local | **Real** | Código local ejecutado por la demo; no implica validación de una política de producción. |
| Historia inicial y juicios de Jev | **Sembrado** | Fixtures con eventos y juicios grabados; Standing calcula `W` al reproducir eventos. |
| Invite, continuidad semántica, Worker, Reasoner, diario, checkpoint y transporte entre agentes | **Simulado** en la demo | Dobles locales; la continuidad de demo usa comparación de palabras, no Pinecone. |
| Link y pagos | **Simulado** | La aprobación y el libro son dobles; ningún pago es real. |
| Adaptadores de Box, Jev, Pinecone, Ollama Cloud, Apify, Link y checkpoints | **Solo fake** | Los adaptadores están ejercitados contra fakes; ningún servicio externo se probó con una cuenta o credencial real. |
| FR-19: comunicación entre Sprites de cuentas distintas | **Simulado** | No se ha acreditado el intercambio entre Sprites reales. |

No se llamó a Fly, Sprites, Box, Pinecone, Ollama, Jev, Apify ni Link para esta demo. Los resultados describen el comportamiento local demostrado; no describen integraciones externas verificadas.

## Límites

La tesis *Wired Together* estudia redes de 3–9 agentes y reporta mejoras modestas; Standing no afirma resultados a mayor escala ni una mejora general. Los valores de regla, niveles, exploración y gasto son provisionales (PA-03) y necesitan calibración.

Siguen sin verificarse contra servicios reales: la ruta de subida de Box por el gateway (`H-016`), la composición que fuerce el modo gateway para los conectores (`H-022`) y el transporte entre cuentas/sprites (`H-030`). Las integraciones de los adaptadores se probaron solo con fakes.

## Escrito por IA

Todo el código de los paquetes `standing-*` y estos documentos fueron escritos por agentes de IA: Codex con gpt-6-luna y gpt-6-sol, y OpenCode con hy4-flash-free, orquestados por Claude. Las decisiones de producto vienen del documento de contexto del usuario, no de los agentes.

> An orchestrator schedules collaboration. It doesn't remember it.

## Documentación y auditoría

- [Arquitectura](docs/ARCHITECTURE.md)
- [Documentos de Standing](docs/standing/)
- [Informe final de auditoría](audit/INFORME-FINAL.md) · [Estado: real, simulado y qué falta](ESTADO.md)
