# @chicken-dinner/jev

Cliente de **System One** (Jev) para decisiones estructuradas: `Noul` —P(sí)—, `Choice` y `Score`. Sin dependencias de runtime: solo Node 24, `node:*` y `fetch`; TypeScript se ejecuta con type stripping nativo.

## Puerto

```ts
import { createJevClient, type JevClient } from '@chicken-dinner/jev';

const client: JevClient = createJevClient({
  provider: 'typesafe',                      // o 'openrouter' | 'ollama'
  auth: { kind: 'token', token: process.env.TYPESAFE_API_KEY! },
  // En un Sprite usa el gateway; el token vive en el connector:
  // auth: { kind: 'gateway', connectionId: 'conn-123' },
  model: 'jev-latest',
});

const res = await client.systemOne({
  state: 'Me cobraron dos veces. Quiero que me devuelvan el dinero.',
  model: 'jev-latest',
  questions: {
    quiere_reembolso: {
      type: 'noul',
      instructions: '¿El cliente pide dinero de vuelta?',
      criteria: {
        true: 'Pide un reembolso o devolución',
        false: 'Solo pregunta por el cargo',
      },
    },
    equipo: {
      type: 'choice',
      instructions: '¿Qué equipo debe atender el caso?',
      criteria: { facturacion: 'Cobros y reembolsos', tecnico: 'Errores del producto' },
    },
    urgencia: {
      type: 'score',
      instructions: '¿Qué tan urgente es?',
      criteria: ['Puede esperar', 'Esta semana', 'Hoy mismo'],
    },
  },
});

const noul = res.answers['quiere_reembolso'];
if (noul?.kind === 'noul' && noul.pYes >= 0.7) {
  await aprobarReembolso();
}
```

`text` de Noul es una probabilidad, no un booleano: 0.7 / 0.3 son umbrales de partida; la banda intermedia conviene enviarla a revisión. En `Choice` y `Score`, consulta `probabilities` y `confidence` antes de actuar; un `confidence` alto no garantiza acierto.

## Validación estricta y registro

- Cualquier probabilidad **no finita** (`NaN`, `Infinity`), ausente, no numérica o fuera de `[0, 1]` produce `answer.kind === 'unknown'`, se añade a `response.invalid` y se emite en `onDiagnostic({ kind: 'invalid_answer', ... })`. Nunca se sustituye por `0`, `null` ni una lista vacía.
- Un error de la API (HTTP no 2xx, JSON inválido, `usage`/`answers` mal formados) lanza `JevError` con `code` estable (`http`, `invalid_response`, `transport`, …); nunca se interpreta como «no» ni como respuesta vacía.
- Los números no finitos en `state`, `instructions` o `criteria` y el anidamiento > 64 se rechazan con `JevError('invalid_request')` antes de enviar.
- Las credenciales no aparecen en mensajes de error, diagnostics ni logs.

```ts
import { isJevError } from '@chicken-dinner/jev';

try {
  await client.systemOne(request);
} catch (error) {
  if (isJevError(error, 'http') && error.status === 429) {
    // retroceso exponencial; no tratar como "no"
  } else throw error;
}
```

## Límites antes de enviar

`LIMITS` contiene `maxRequestTokens = 64_000` y `maxQuestionTokens = 32_000` (estado + una pregunta). `validateRequestSize()` se ejecuta dentro de `systemOne()` antes de cualquier petición; si se excede, lanza `JevError('limit_exceeded')`. Con `longContext: true` se usan `LONG_CONTEXT_LIMITS` (262 000/262 000), acordes con la cabecera `TypeSafe-Danger-Zone-Long-Context: true`. Puedes inyectar `estimateTokens` y `onDiagnostic({ kind: 'request', ..., requestTokens })` para auditar el tamaño.

## Bases URL registradas e intercambiables

| Proveedor | Base URL | `POST` | Gateway de Sprites |
|---|---|---|---|
| TypeSafe | `https://api.typesafe.ai` | `/v1/systemone` | `/v1/gateway/typesafe/<id>/v1/systemone` |
| OpenRouter | `https://openrouter.ai/api` | `/api/v1/systemone` | `/v1/gateway/openrouter/<id>/v1/systemone` |
| Ollama Cloud | `https://ollama.com` | `/v1/systemone` | `/v1/gateway/ollama/<id>/v1/systemone` |
| Gemini Decisions | `https://generativelanguage.googleapis.com` | `/v1beta/decisions` | `/v1/gateway/gemini/<id>/v1beta/decisions` |

Están en `JEV_ENDPOINTS` y se pueden sustituir con `endpoint: { baseUrl, systemOnePath, gatewaySystemOnePath, ... }`. En modo `gateway` no se envía `Authorization`: el gateway inyecta la credencial. En modo `token` el header `Authorization: Bearer` se usa solo contra la base URL configurada.

`GET /v1/models` se expone en `client.listModels()`. La base URL de OpenRouter está registrada, pero su Models API devuelve otra forma (ver supuestos). Ollama y Gemini no ofrecen el formato de TypeSafe y devuelven `JevError('unsupported')`.

## Gemini Decisions (adaptador aparte)

```ts
import { createGeminiDecisionsClient } from '@chicken-dinner/jev';

const gemini = createGeminiDecisionsClient({
  auth: { kind: 'gateway', connectionId: 'conn-gemini' },
  // model por defecto: gemini-decision-1
});
const res = await gemini.systemOne({
  state: 'La taza llegó rota.',
  model: 'gemini-decision-1',
  questions: { roto: { type: 'noul', instructions: '¿Llegó roto?' } },
});
```

El adaptador convierte `state` estructurado en un bloque de texto, reescribe `criteria.true/false` a `true_description/false_description`, usa `x-goog-api-key` solo en modo directo y mapea `total_input_tokens`/`total_output_tokens` al `usage` del puerto. Las respuestas pasan por el mismo parser estricto.

## Tests y verificación

```bash
node toolchain/node_modules/typescript/bin/tsc -p packages/jev/tsconfig.json
node --test "packages/jev/test/**/*.test.ts"
```

Los tests usan `node:test` contra un servidor `node:http` en `127.0.0.1:0` y transportes capturadores. No hay red real. Los fakes están en `@chicken-dinner/jev/testing` (`startFakeJevServer`, `recordingTransport`, `scenarioState` en `test/contract.ts`).

## Supuestos no verificados contra la API real

- El conteo de tokens es una heurística conservadora (`bytes UTF-8 / 4`), no el tokenizador de Jev. Sirve como cortocircuito local; el proveedor puede contar distinto y rechazar con 400. No se verificó contrarespuesta real.
- **Verificado en vivo el 28 nov 2026:** los conectores `typesafe`, `openrouter`, `ollama` y `gemini` existen en el gateway. El conector `openrouter` ya apunta a `https://openrouter.ai/api`: `/v1/models` responde 200 y `/api/v1/models` responde 404. Por eso la ruta del gateway es `/v1/systemone`. En OpenRouter, Jev aparece como el modelo `typesafe/jev-router`.
- **Sin verificar:** que el conector `openrouter` acepte `POST /v1/systemone`. Su `usage_snippet` solo muestra `/v1/chat/completions` y `/v1/models`. La prueba consume crédito y queda para la etapa 4d.
- OpenRouter expone `GET /api/v1/models` con la forma de Models API de OpenRouter, no con `{ models: [{ name, description, release_date }] }`; el parser de `listModels()` espera la forma de TypeSafe y, por eso, en OpenRouter puede fallar con `invalid_response`. Se prefiere `provider: 'typesafe'` con base URL de OpenRouter cuando se necesite listar.
- La documentación de Ollama Cloud limita las peticiones a 64 preguntas, nombres de hasta 100 caracteres y 13 MiB; este módulo no impone esos límites porque son específicos del proveedor. Tampoco envía `images` ni `keep_alive`.
- Los límites de `criteria` (Choice 1–255, Score 1–10 en el OpenAPI de TypeSafe; Score 2–255 en Gemini) y el máximo de 1 000 preguntas de Gemini no se validan localmente: el proveedor responde 400 y el cliente lo propaga como `JevError('http')`.
- La cabecera `TypeSafe-Danger-Zone-Long-Context: true` se envía cuando `request.longContext === true` y eleva las cotas locales a 262 000/262 000; no se comprobó el comportamiento real del proveedor con esa cabecera.
- Gemini devuelve `confidence` también en `noul`, mientras TypeSafe no lo hace; el tipo `NoulAnswer.confidence` es opcional para representar ambas cosas. Las semánticas de `confidence` no son idénticas entre proveedores.
- No se distinguen todos los estados especiales (402 de Ollama Cloud, 529 de TypeSafe, 413/415): se agrupan bajo `JevError('http')` con el `status` intacto para que el llamador decida.
