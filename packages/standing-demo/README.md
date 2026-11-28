# @chicken-dinner/standing-demo

Demo reproducible de Standing y evidencia estática en `out/proof/`, sin red ni dependencias adicionales. Node 24 o posterior es necesario para ejecutar TypeScript con el type stripping nativo.

```powershell
node packages/standing-demo/src/run.ts
node packages/standing-demo/src/run.ts --out $env:TEMP/standing-proof
node toolchain/node_modules/typescript/bin/tsc -p packages/standing-demo/tsconfig.json
node --test "packages/standing-demo/test/**/*.test.ts"
```

El demo reproduce cinco pasos de diez segundos, controles negativos ejecutados y `proof.json`; cualquier resultado distinto al esperado hace que el proceso termine con código 1. Los juicios se cargan por `interactionId` desde `fixtures/jev-recorded.json`; un juicio faltante detiene el recorrido. `fixtures/seed-events.json` contiene historia como eventos, y Standing calcula los pesos al reproducirla. No hay pesos W escritos en fixtures.

## Real / Sembrado / Simulado

- **Real:** reglas, niveles, topes, marcas de continuidad de texto local, consolidación, diff y checkpoint en memoria ejecutados por los paquetes Standing.
- **Sembrado:** eventos de historia anterior y juicios grabados de Jev. La etiqueta de consola y `/proof` está en español: `sembrado`.
- **Simulado:** invitaciones locales, servicio worker, razonamiento, diario, pagos Link, transporte entre agentes y pagos dentro del tope. No se mueve dinero y no se accede a servicios externos.

El detector de continuidad es comparación local de palabras; no es Pinecone ni verificación semántica. Los dobles de diario y checkpoint no sobreviven a reiniciar el proceso. El demo sin red muestra la política; cualquier nuevo lazo empieza en cero y una primera compra siempre requiere aprobación.

## Escrito por IA

El código y los fixtures de este paquete fueron escritos por IA y revisados contra los requisitos locales del repositorio. Los paquetes `standing-core`, `standing-ports` y `standing-host` se usan mediante sus APIs públicas y no se modifican en este trabajo.

## Límites

Esta demostración no prueba comunicación entre cuentas o Sprites reales, pagos reales ni mejoras a escala. La tesis citada por el proyecto estudia redes de 3–9 agentes; no se extrapolan resultados de ese tamaño a una mejora general. La política de tope usa los valores provisionales documentados por `standing-core`.

## Trabajo pendiente para el bulk

- Integrar el transporte con Sprites de cuentas distintas cuando esa ruta esté validada.
- Conectar diario y checkpoints persistentes para que sobrevivan reinicios.
- Sustituir la similitud local por Pinecone en la integración real; mantener esta ruta local para replay sin red.
