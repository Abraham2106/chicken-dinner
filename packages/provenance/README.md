# @chicken-dinner/provenance

Tarjeta de procedencia y contexto de una afirmación en cinco partes: **semántica, autoridad, política, frescura y procedencia**. Es código real sobre Node ≥ 24 con type stripping nativo: sin dependencias externas, sin llaves ni tokens en código o logs, y con la regla de que un error de API nunca se convierte en «no» ni en una lista vacía.

Fuentes consultadas:

- Charla: https://www.youtube.com/watch?v=6EHK5AZwXeA
- Página del evento: https://luma.com/pinecone-vectors-to-context
- Comparativa de knowledge engines: https://www.pinecone.io/compare/best-knowledge-engine-platforms/
- Cómo funcionan los knowledge engines: https://www.pinecone.io/learn/how-knowledge-engines-work/
- Connectors de Sprites (Fly.io): https://docs.fly.io/sprites/concepts/connectors

## Uso rápido

```ts
import { makeCard } from '@chicken-dinner/provenance/testing';
import {
  assertValidProvenanceCard,
  renderCardText,
  renderCardJson,
  parseCardJson,
  missingContextParts,
  assertValidClaim,
  resolveConflict,
  renderResolutionText,
  type Claim,
} from '@chicken-dinner/provenance';

// Tarjeta de procedencia: SHA-1 de 40 hexadecimales en minúscula.
const card = makeCard({
  source: { id: 'politica-2026', sha1: 'a'.repeat(40), location: 'docs/politica.md' },
});
assertValidProvenanceCard(card);
console.log(renderCardText(card));
const recovered = parseCardJson(renderCardJson(card));
console.log(recovered.source.id);

function claim(id: string, statement: string, asOf: string, level: number): Claim {
  return {
    id,
    subject: 'política de reembolsos',
    statement,
    context: {
      semantics: { meaning: 'plazo de devolución', task: 'responder preguntas de reembolso' },
      authority: { level, basis: 'documento interno aprobado' },
      policy: { effect: 'allow', rule: 'uso interno' },
      freshness: { asOf, supersedes: [] },
      provenance: makeCard(),
    },
  };
}

const anterior = claim('c-1', 'Reembolso en 30 días', '2026-01-01T00:00:00Z', 1);
const reciente = claim('c-2', 'Reembolso en 14 días', '2026-06-01T00:00:00Z', 1);
assertValidClaim(anterior);
assertValidClaim(reciente);
console.log(missingContextParts(reciente)); // []

// Caso 1: dos claims con distinta fecha -> gana la más reciente.
const ganador = resolveConflict([anterior, reciente]);
console.log(ganador.kind); // 'resolved'
console.log(renderResolutionText(ganador));

// Caso 2: la más reciente tiene MENOS autoridad -> se pide decisión humana.
const recienteDebil = claim('c-3', 'Reembolso en 14 días', '2026-06-01T00:00:00Z', 1);
const antiguaFuerte = claim('c-4', 'Reembolso en 30 días', '2026-01-01T00:00:00Z', 9);
const decision = resolveConflict([recienteDebil, antiguaFuerte]);
console.log(decision.kind); // 'ask'
console.log(renderResolutionText(decision));
```

## Las cinco partes del contexto

Toda `Claim` lleva un `context` con cinco partes; `missingContextParts` dice cuáles faltan o están incompletas y `assertValidClaim` lanza `ProvenanceError` si el contexto no está completo.

| Parte | Campos | Qué responde |
| --- | --- | --- |
| **Semántica** (`semantics`) | `meaning`, `task` | ¿Qué significa y para qué tarea sirve esta afirmación? |
| **Autoridad** (`authority`) | `level` (entero ≥ 0), `basis` | ¿Quién la respalda y con qué fuerza? |
| **Política** (`policy`) | `effect` (`allow`, `deny`, `require_approval`), `rule` | ¿Qué regla permite, prohíbe o exige aprobación al usarla? |
| **Frescura** (`freshness`) | `asOf` (fecha ISO), `supersedes` | ¿Desde cuándo es válida y a qué afirmaciones reemplaza? |
| **Procedencia** (`provenance`) | tarjeta `ProvenanceCard` | ¿De dónde sale exactamente (fuente + SHA-1, ejecución de herramienta, Sprite y fecha observada)? |

La tarjeta de procedencia (`ProvenanceCard`) registra `source` (id, sha1, location), `toolRun` (runId, herramienta, modelo, proveedor), `sprite` (nombre y permiso) y `observedAt`. Se valida con `assertValidProvenanceCard`, se renderiza en texto o JSON con `renderCardText`/`renderCardJson` y se reconstruye con `parseCardJson`.

## Regla de decisión

`claimsConflict` detecta contradicción: mismo `subject` normalizado y `statement` distinto. `resolveConflict` devuelve un `Resolution`:

1. Con una sola fuente, gana esa fuente (`kind: 'resolved'`).
2. Con varias, gana la **más reciente** por `freshness.asOf`; en empate desempata la mayor autoridad y, si también empatan, el `id`.
3. Si la fuente más reciente tiene **menos autoridad** que otra fuente, no se decide: devuelve `kind: 'ask'` con todos los candidatos para que decida una persona.

`renderResolutionText` explica por qué se eligió (o por qué se pregunta) e incluye la tarjeta del ganador cuando aplica. Nunca se devuelve un valor por omisión falso: si faltan datos o hay un error, se lanza `ProvenanceError` con un `code` estable.

## Transporte: gateway vs token directo

El transporte HTTP es inyectable (`HttpTransport`), así que los tests usan `createStubTransport` de `@chicken-dinner/provenance/testing` y no tocan la red.

- **Gateway (dentro de un Sprite):** `resolveEndpoint('box', { kind: 'gateway', connectionId })` construye la URL sobre `SPRITES_GATEWAY_BASE` (`https://api.sprites.dev/v1/gateway`) y solo añade `content-type`. **No se envía cabecera `Authorization`**: el gateway identifica al Sprite y Fly adjunta la credencial cifrada.
- **Token directo (solo desarrollo local y tests):** `resolveEndpoint('box', { kind: 'token', baseUrl, token })` añade `Authorization: Bearer <token>`. El token se inyecta desde fuera; nunca se escribe en código ni en logs.

`requireOk` convierte cualquier respuesta HTTP fuera de 2xx en un `ProvenanceError('remote')` con el código de estado. Un error HTTP **nunca** se transforma en «no» ni en una lista vacía; el cuerpo del error no se incluye en el mensaje porque podría contener secretos. `fetchSourceDigest` usa el mismo transporte y verifica la tarjeta con `assertCardMatchesDigest`.

## Arquitectura de `src/`

```
src/
  types.ts      contrato público: ProvenanceCard, Claim, ClaimContext y las cinco partes,
                CONTEXT_PARTS, SHA1_PATTERN
  errors.ts     ProvenanceError con code estable (invalid_card, invalid_claim,
                invalid_context, invalid_conflict, invalid_option, transport, remote)
  card.ts       validar, inspeccionar, renderizar y parsear tarjetas; validación de SHA-1
  context.ts    completitud del contexto: missingContextParts, hasAllContextParts,
                assertClaimContext, assertValidClaim
  conflict.ts   detección de contradicción y resolución (recent wins / ask)
  transport.ts  transporte HTTP inyectable, SPRITES_GATEWAY_BASE, resolveEndpoint, requireOk
  digest.ts     sha1Hex, codificación de ruta, fetchSourceDigest, assertCardMatchesDigest
  testing.ts    makeCard y createStubTransport (solo para tests)
  index.ts      API pública del paquete
```

## Pruebas

Desde la raíz del repo:

```
node --test "packages/provenance/test/**/*.test.ts"
node C:/Users/solan/Documents/Personal/Startup/agente-accion-de-gracias/toolchain/node_modules/typescript/bin/tsc -p packages/provenance/tsconfig.json
```

## Trabajo pendiente para el bulk

Esta entrega cubre el contrato, la validación pura, la resolución de conflictos, el transporte inyectable y el digest. Queda fuera:

- **Cliente de Pinecone Nexus/KnowQL no implementado**: no hay adapter que consulte esos endpoints; solo está el transporte HTTP genérico y la resolución de endpoints.
- **Sin parser de `/v1/gateway/list`**: no se descubren las conexiones disponibles del gateway; el `connectionId` se recibe ya resuelto.
- **Verificación de SHA-1 solo sobre el cuerpo UTF-8**: `fetchSourceDigest` calcula `sha1Hex(Buffer.from(body, 'utf8'))`; no soporta bytes binarios, streaming ni archivos grandes.
- Sin persistencia de tarjetas ni índice de claims: todo funciona en memoria dentro del proceso.
- `require_approval` solo se valida como valor de política; no hay flujo end-to-end que ejecute la aprobación.

## Supuestos no verificados contra la API real

- La **división en cinco partes** (semántica, autoridad, política, frescura, procedencia) proviene de la charla y de la página del evento indicadas arriba. **No existe un esquema de API consultable** que defina esos cinco campos: son una modelización inspirada en esa charla, no un contrato oficial de Pinecone u otra API.
- El **orden de precedencia** (gana la más reciente; si la más reciente tiene menos autoridad, se pregunta a una persona) es una **decisión de diseño inspirada en la charla**, no una regla documentada de ninguna API. Conviene no presentarla como comportamiento oficial de un producto.
- La **URL del gateway** (`https://api.sprites.dev/v1/gateway/<provider>/<connection_id>/<path>`) y la **ausencia de cabecera `Authorization`** sí están documentadas en Fly.io: https://docs.fly.io/sprites/concepts/connectors. El listado (`/v1/gateway/list`) también aparece en esa documentación, aunque este paquete todavía no lo consume (ver pendientes).
