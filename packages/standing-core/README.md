# @chicken-dinner/standing-core

Núcleo determinista de Standing. Es lógica pura en TypeScript; no importa otros paquetes ni realiza I/O de red.

## API

`src/index.ts` exporta los tipos del dominio, `applyRule`, `DEFAULT_PARAMS`, `BondStore`, `replay`, funciones de nivel y tope, elección reproducible de contraparte, consolidación, diff de redes y generación de líneas de diario.

```ts
import { BondStore, DEFAULT_PARAMS } from '@chicken-dinner/standing-core';

const bonds = new BondStore(DEFAULT_PARAMS);
bonds.append({
  id: 'evt-1', at: '2026-11-28T12:00:00.000Z',
  from: { agentId: 'agent-A', ownerId: 'alice' },
  to: { agentId: 'agent-B', ownerId: 'bob' },
  fromOwner: 'alice', toOwner: 'bob', origin: 'real',
  cause: 'adoptó el resultado y salió bien',
  kind: 'interaction', adopted: 1, outcome: 0.9, failed: 0,
});
const bond = bonds.get('agent-A', 'agent-B');
```

`BondStore` mantiene eventos y deriva W mediante replay. La instantánea JSON contiene eventos y las claves marcadas como podadas; nunca contiene un W editable. Un lazo dirigido nuevo empieza en cero y su dueño es el `ownerId` del agente destino. `recalculationCount` cuenta lazos recalculados por append.

Eventos `human-correction` fijan W al valor indicado y se conservan en la historia. `continuity-flag` equivale a un fallo sin adopción. La consolidación agrega un evento `decay` por lazo transcurrido y marca como podados los pesos menores al umbral, manteniendo su historial. Para persistir una instantánea, el llamador es responsable del I/O.

`chooseCounterparty` recibe un PRNG; `mulberry32(seed)` produce una secuencia reproducible. Dentro de `rate`, elige uniformemente entre candidatos con W bajo el umbral `knownThreshold`, si existen; fuera de esas elecciones selecciona el W mayor.

## Parámetros provisionales

`DEFAULT_PARAMS` es provisional (PA-03): η0=0.05, η+=0.15, η−=0.6, λ=0.01; poda=0.02; exploración=0.1; niveles `new` desde 0 y `known` desde 0.35; tope USD con piso 1, techo 20 y exponente 2. Se deben calibrar antes de tratar estos valores como política de producción.

## Diferencias con la tesis

La regla de *Wired Together* usa el valor absoluto de la recompensa, por lo que una interacción mala también puede fortalecer el lazo. Standing controla permisos y dinero: un evento marcado con fallo no aplica refuerzo, y castigo más olvido solo pueden mantener o reducir W (ADR-005). Esta garantía prevalece incluso si el evento indica simultáneamente `adopted: 1` y `failed: 1`; ese caso contradictorio se interpreta como fallo, sin refuerzo.

## Límites

El paquete no implementa invitaciones, continuidad semántica, pagos reales, diario Box, checkpoints ni almacenamiento persistente. `BondStore` es una implementación en memoria y deja la persistencia al paquete de infraestructura.
