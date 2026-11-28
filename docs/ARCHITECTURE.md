# Standing: arquitectura

Standing es una capa de confianza aprendida para agentes de dueños distintos que corren en Fly.io Sprites. Cada relación tiene un lazo dirigido `W` entre 0 y 1 que determina el tope de gasto, los permisos y la continuidad de identidad. El lazo se aprende de eventos de la relación, no de pesos escritos a mano, con una regla hebbiana modulada por recompensa adaptada de *Wired Together*.

## Paquetes del producto

| Paquete | Responsabilidad |
|---|---|
| `standing-core` | Lógica pura de los lazos: regla y replay de eventos, niveles, topes, exploración, consolidación, diffs y descripción de cambios. No hace I/O. |
| `standing-ports` | Los ocho puertos de frontera (Invite, Payments, Continuity, Judge, Journal, Worker, Reasoner y Sleep), dobles locales y adaptadores. Los adaptadores reciben clientes/transporte configurados por el llamador. |
| `standing-host` | Anfitrión que coordina una petición, billetera del visitante, consolidación nocturna, correcciones y transporte HTTP local simulado. No configura conexiones externas. |
| `standing-demo` | Demo reproducible de 60 segundos y generador de la evidencia estática en `packages/standing-demo/out/proof/` (`index.html` y `proof.json`). |

### Recorrido de una petición en 10 pasos

El recorrido lo coordina `standing-host`; las flechas señalan el paquete y puerto o función que participa en cada paso.

1. **Llega e identifica** — `standing-host` → puerto **Invite** de `standing-ports`: verifica invitación, servicio, visitante, dueño y vencimiento; si falla, no crea lazo ni llama al worker.
2. **Comprueba continuidad** — `standing-host` → puerto **Continuity** (`standing-ports`): compara con la historia privada, registra una marca si corresponde y recuerda la petición. Una marca fuerza el nivel `new` para esta petición.
3. **Elige nivel y permisos** — `standing-host` + `standing-core`: consulta el lazo anfitrión → visitante y la tabla de niveles; puede limitar el servicio a lectura.
4. **Presta el servicio** — `standing-host` → puerto **Worker** (`standing-ports`): procesa el resultado como dato no confiable y lo sanea.
5. **Razona** — `standing-host` → puerto **Reasoner** (`standing-ports`): aporta historia privada y datos saneados bajo una instrucción fija.
6. **Decide el pago** — billetera de `standing-host` + `standing-core` → puerto **Payments** (`standing-ports`): el visitante usa su propio lazo visitante → anfitrión; la primera compra requiere aprobación y los pagos automáticos son registros simulados.
7. **Juzga el resultado** — `standing-host` → puerto **Judge** (`standing-ports`): obtiene `r`, fallo y justificación; el juicio no cambia directamente reglas ni permisos.
8. **Aprende** — `standing-host` → `BondStore`/regla de `standing-core`: añade al store anfitrión el evento dirigido anfitrión → visitante y deriva el nuevo `W` reproduciendo eventos.
9. **Anota el cambio** — `standing-host` → puerto **Journal** (`standing-ports`) y funciones de `standing-core`: escribe causa, término dominante y etiqueta de evidencia.
10. **Responde y deja rastro** — `standing-host` devuelve la traza; `standing-demo` muestra el recorrido, controles negativos y evidencia en `/proof`.

El anfitrión y el pagador mantienen stores separados y consultan sus propios lazos salientes. Una interacción comparte su `interactionId` y juicio, pero no sincroniza stores por sí sola (PA-14, SUP-07).

## Regla FR-03

Después de cada interacción evaluada, `Bond Rule` aplica:

```text
ΔW_ij = (η0 + η+ · r_ij) · c_ij · (1 − W_ij) − η− · φ_ij · W_ij − λ · W_ij
W_ij  = clip(W_ij + ΔW_ij, 0, 1)
```

- `W_ij`: confianza aprendida de `i` hacia `j`, en `[0,1]`.
- `c_ij`: adopción del resultado por `i` (`1` sí, `0` no); mensajes sin adopción no refuerzan el lazo.
- `r_ij`: resultado juzgado por Jev, en `[0,1]`.
- `φ_ij`: fallo (`1` sí, `0` no).
- `η0`: refuerzo base por adopción; `η+`: refuerzo extra proporcional a `r`; `η−`: fuerza del castigo por fallo.
- `λ`: olvido lento, tanto en actualizaciones como en consolidación.
- `(1 − W_ij)`: saturación del refuerzo; `clip(·, 0, 1)` mantiene el lazo acotado.

Una mala interacción solo debilita el lazo; a diferencia de la ecuación de la tesis, el fallo no lo refuerza. Esta decisión protege las capas de dinero y permisos (ADR-005). Los parámetros de operación siguen siendo provisionales (PA-03).

## Decisiones de arquitectura

Las decisiones completas y sus estados están en [docs/standing/ADRs.md](standing/ADRs.md).

- [ADR-001](standing/ADRs.md#adr-001-grafo-hebbiano-como-sustrato-de-confianza): un lazo aprendido por relación controla gasto, permisos y continuidad.
- [ADR-002](standing/ADRs.md#adr-002-reputación-ligada-al-dueño-no-al-agente) y [ADR-003](standing/ADRs.md#adr-003-invitación-en-vez-de-verificación-de-identidad-kya): identidad raíz ligada al dueño y acceso por invitación.
- [ADR-004](standing/ADRs.md#adr-004-disparar-juntos--adopción-del-resultado-no-mensajes) y [ADR-005](standing/ADRs.md#adr-005-una-mala-interacción-solo-debilita): se aprende de adoptar el resultado; un fallo nunca aumenta confianza.
- [ADR-006](standing/ADRs.md#adr-006-link-en-vez-de-x402-o-pagos-cripto), [ADR-007](standing/ADRs.md#adr-007-lógica-en-código-jev-solo-para-salió-bien) y [ADR-015](standing/ADRs.md#adr-015-pagos-siguientes-como-registro-simulado-y-marcado): Link es el camino previsto para aprobación inicial; Jev solo juzga resultados; pagos automáticos se registran como simulados. No se usa x402 ni cripto.
- [ADR-008](standing/ADRs.md#adr-008-pinecone-como-detector-de-continuidad), [ADR-009](standing/ADRs.md#adr-009-box-como-diario-legible-y-punto-de-corrección-humana) y [ADR-010](standing/ADRs.md#adr-010-ollama-cloud-para-razonar-sobre-historia-privada): proveedores previstos para continuidad, diario y razonamiento privado.
- [ADR-011](standing/ADRs.md#adr-011-consolidación-nocturna-ligada-al-sueño-del-sprite-y-a-checkpoints): consolidar antes de dormir o al despertar; decisión aún propuesta.
- [ADR-012](standing/ADRs.md#adr-012-historia-sembrada-como-eventos-nunca-como-pesos-dibujados): la historia sembrada son eventos; `W` siempre se calcula.
- [ADR-013](standing/ADRs.md#adr-013-topología-de-comunicación-entre-sprites-de-cuentas-distintas): topología entre cuentas aún propuesta; el transporte de esta demo es simulado.
- [ADR-014](standing/ADRs.md#adr-014-tope-de-gasto-sublineal-con-techo-duro) y [ADR-016](standing/ADRs.md#adr-016-porcentaje-de-exploración-hacia-lazos-débiles-o-nuevos): tope sublineal con techo duro y exploración reproducible; varios parámetros siguen abiertos.
- [ADR-017](standing/ADRs.md#adr-017-página-proof-con-controles-negativos-y-etiquetas) y [ADR-018](standing/ADRs.md#adr-018-alcance-mínimo-y-orden-de-recorte): `/proof` hace visibles resultados y nivel de evidencia; el orden de recorte conserva un demo coherente.

## Adaptadores heredados y límites del recorrido

`standing-ports` puede adaptar estos paquetes heredados: `link-payments` (Payments), `pinecone` (Continuity), `jev` (Judge), `box` (Journal), `apify` (Worker), `ollama-cloud` (Reasoner) y `checkpoints` (Sleep). El puerto Invite usa un doble local; no hay proveedor heredado. Los adaptadores reciben sus clientes; no se configuran credenciales ni conexiones remotas desde `standing-host`.

La implementación de demo no llama a servicios externos: usa dobles, transporte local y juicios grabados. Los adaptadores disponibles se han probado únicamente contra fakes. Los paquetes heredados `blob`, `brain-hands`, `connectors-misc`, `context-meter`, `core`, `curated-memory`, `decisions`, `evals`, `handoff`, `http402`, `kv`, `learning-loop`, `policy`, `proof-site`, `provenance`, `route-policy`, `scorer`, `sprite-rebuild`, `sprite-runtime`, `sprites-gateway` y `temporal-facts` quedan fuera del recorrido/runtime de Standing: las funciones del producto las cubren sus cuatro paquetes y los puertos descritos arriba. En particular, `http402` queda fuera por ADR-006 y U-04 (sin x402 ni pagos cripto); `policy`, `kv`, `context-meter`, `decisions`, `evals` y `brain-hands` no participan en la ruta de una petición. Ningún paquete se borró. Aunque estén fuera del runtime de Standing, los comandos generales de `scripts/run-all.mjs` recorren todos los paquetes del repositorio para typecheck y tests.

## Toolchain y ejecución sin red

El repositorio requiere Node.js `>=24`, que ejecuta los archivos TypeScript con el type stripping nativo y sintaxis borrable. El toolchain usado por los scripts está vendorizado en `toolchain/`; no hay que descargar dependencias. `scripts/run-all.mjs` ejecuta `typecheck` o `test` por paquete. `npm run loc` es el comando previsto para reportar líneas de código cuando el script esté disponible.

Desde la raíz, con Node instalado y el repositorio clonado, la verificación y demo local no requieren red:

```powershell
node --version
node scripts/run-all.mjs typecheck
node scripts/run-all.mjs test
node packages/standing-demo/src/run.ts
```

La demo escribe `packages/standing-demo/out/proof/index.html` y `packages/standing-demo/out/proof/proof.json`. El `package.json` de este checkout no declara todavía el script `npm run loc`; consúltese la sección de verificación de `audit/entregas/docs-standing.md` para la salida observada.