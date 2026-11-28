# `@chicken-dinner/ollama-cloud`

Cliente de Ollama Cloud sin dependencias de runtime (solo Node ≥ 24 y `node:*`).
Cubre `/api/chat` y `/api/generate` (NDJSON), `/v1/chat/completions` (JSON y SSE),
`/api/tags`, uso normalizado, prefijo estable para caché KV, troceo de lecturas por
tiempo y router de un modelo por tarea con razón registrada.

Documentación oficial consultada:

- API: https://docs.ollama.com/api
- Chat: https://docs.ollama.com/api/chat
- Generate: https://docs.ollama.com/api/generate
- Tags: https://docs.ollama.com/api/tags
- Streaming NDJSON: https://docs.ollama.com/api/streaming
- Uso: https://docs.ollama.com/api/usage.md
- Errores: https://docs.ollama.com/api/errors
- Compatibilidad OpenAI: https://docs.ollama.com/api/openai-compatibility
- Gateway de Sprites: https://ollama.com/blog/fly-io-sprites
- Caché KV y agentes de larga duración: https://ollama.com/blog/open-models-long-horizon-agents

## Modos de conexión

```ts
import { OllamaCloudClient } from '@chicken-dinner/ollama-cloud';

// Dentro de un Sprite: el gateway añade la credencial; jamás hay Authorization.
const spriteClient = new OllamaCloudClient({
  auth: { kind: 'gateway', connectionId: '<connection_id>' },
});

// Solo en local: token directo. Nunca pongas el token en código ni en logs.
const localClient = new OllamaCloudClient({
  auth: { kind: 'token', token: process.env.OLLAMA_API_KEY ?? '', baseUrl: 'https://ollama.com' },
});
```

El modo gateway compone
`https://api.sprites.dev/v1/gateway/ollama/<connection_id>/<path>` y no envía
`Authorization`. El modo directousa `Bearer` contra la base indicada (por defecto
`https://ollama.com`). El transporte es inyectable: `transport?: HttpTransport`
permite sustituir `fetch` por un servidor falso o por otra implementación.

## Chat, streaming y uso

```ts
const result = await client.chat({
  model: 'gemma4',
  messages: [{ role: 'user', content: '¿por qué es azul el cielo?' }],
  options: { num_ctx: 65_536, temperature: 0.2 },
});
console.log(result.content, result.usage.promptEvalCachedCount);
```

```ts
for await (const event of client.streamChat({
  model: 'gemma4',
  messages: [{ role: 'user', content: 'explica la dispersión' }],
})) {
  process.stdout.write(event.value.content);
  if (event.value.done) console.log(event.value.usage?.evalCount, event.value.firstTokenMs);
}
```

`usage` normaliza `prompt_eval_count`, `prompt_eval_cached_count`, `eval_count` y
las duraciones en nanosegundos (`total_duration`, `load_duration`,
`prompt_eval_duration`, `eval_duration`). `firstTokenMs` se mide en el cliente
desde el inicio de la petición hasta el primer fragmento con contenido,
pensamiento o herramientas; el reloj se puede inyectar con `clock` para tests.

`streamChatSlices()` / `streamGenerateSlices()` agrupan los eventos en ventanas
de tiempo (`sliceMs`, 25 ms por defecto) y marcan cada trozo con `reason`:
`budget`, `gap` o `end`. Permiten persistir o reenviar progreso en lecturas
largas sin esperar a que termine toda la generación.

## Generate y compatibilidad OpenAI

```ts
const generated = await client.generate({
  model: 'gemma4',
  prompt: '1+1',
  system: 'responde solo el número',
  options: { num_ctx: 2048, temperature: 0 },
});

const openAi = await client.chatCompletions({
  model: 'gemma4',
  messages: [{ role: 'user', content: 'hola' }],
  temperature: 0.1,
  max_tokens: 128,
});

for await (const event of client.streamChatCompletions({
  model: 'gemma4',
  messages: [{ role: 'user', content: 'hola' }],
})) {
  process.stdout.write(event.value.content);
}
```

El streaming de `/v1/chat/completions` usa SSE (`data:` / `[DONE]`), no NDJSON;
se pide `stream_options.include_usage=true` para recibir el uso en la última
trama. `chatCompletions()` también convierte `tool_calls` de OpenAI al formato
del paquete.

## Modelos disponibles

```ts
const models = await client.tags();
console.log(models.map((model) => model.name));
```

## Prefijo estable para caché KV

La caché de prefijo coincide desde el principio hasta el primer token distinto:
cambiar la cabecera invalida todo lo posterior. El contenido fijo (system,
instrucciones, definición de herramientas, ejemplos) va primero y idéntico en
cada turno; lo nuevo se añade al final.

```ts
import { appendTurn, assertSamePrefix, createStablePrefix, truncateWithNotice } from '@chicken-dinner/ollama-cloud';

// Construye el prefijo una vez por sesión y guarda su id.
const prefix = createStablePrefix([
  { role: 'system', content: 'Eres un revisor de código. Responde en español.' },
  { role: 'user', content: 'Herramientas: leer_archivo, buscar.' },
]);
const sessionPrefixId = prefix.id;

async function turn(text: string) {
  assertSamePrefix(prefix, sessionPrefixId);
  const context = truncateWithNotice(text, 100); // avisa de las líneas omitidas
  return client.chat({
    model: 'gemma4',
    messages: appendTurn(prefix, { role: 'user', content: context }),
  });
}
```

No pongas fecha actual, `git status` ni nivel de razonamiento en el prefijo:
esos valores van en el mensaje nuevo. `prefixId()` es un sha256 local para
detectar derivas; no se envía a la API.

## Router de un modelo por tarea

```ts
import { createTaskRouter, OllamaCloudClient } from '@chicken-dinner/ollama-cloud';

const router = createTaskRouter({
  name: 'fuzz',
  executor: client,
  routes: [
    { task: 'generar-entradas', model: 'nemotron-3-nano:30b', reason: 'barato para fuzzing' },
    { task: 'triar-crashes', model: 'kimi-k3', reason: 'contexto largo para diagnosticar' },
  ],
  fallback: { task: '*', model: 'kimi-k3', reason: 'modelo general para tareas imprevistas' },
});

const { decision, result } = await router.run('triar-crashes', [
  { role: 'user', content: 'analiza este stack trace' },
]);
console.log(decision.model, decision.reason, decision.decidedAt, result.content);
console.log(router.history()); // razón de cada decisión, en orden
```

Sin ruta y sin `fallback` se lanza `OllamaError('no_route')`: nunca se elige un
modelo al azar. Si el ejecutor falla, el error se propaga y la decisión queda
registrada.

## Errores

Todos los fallos son `OllamaError` con `code` estable y, cuando aplica, `status`:
`invalid_request`, `auth`, `not_found`, `rate_limited`, `server`, `transport`,
`protocol`, `stream`, `no_route`. Un error de la API **nunca** se trata como
"no", como cadena vacía ni como lista vacía; un stream con `{"error": ...}` o
sin evento final `done` también falla. Los mensajes no incluyen cabeceras ni
credenciales.

## Pruebas

```sh
node --test "packages/ollama-cloud/test/**/*.test.ts"
```

Usan `node:http` con servidores falsos y ejecutores/transportes en memoria; no
hay red real. Los fakes están en `test/fakes/ollama-server.ts` y las utilidades
públicas en `@chicken-dinner/ollama-cloud/testing`.

## Supuestos no verificados contra la API real

- `prompt_tokens_details.cached_tokens` en `/v1/chat/completions`: la página de
  compatibilidad documenta `include_usage`, pero no detalla ese campo; se lee si
  aparece y se usa `0` si no. La caché nativa sí está documentada en
  `prompt_eval_cached_count`.
- No se envía `prompt_cache_key` ni ninguna cabecera de afinidad de caché: el
  artículo de agentes de larga duración la describe como mecanismo del motor,
  pero no como parámetro documentado de esta API. El id del prefijo es solo
  local.
- El gateway de Sprites sirve las rutas `/api/*` además de `/v1/*` (el blog lo
  afirma), pero no se ha probado con un conector real.
- `firstTokenMs` es una medición del cliente; no es una métrica devuelta por
  Ollama. Depende de cuándo llegue el fragmento al proceso.
- El troceo por tiempo agrupa eventos ya recibidos según sus marcas de tiempo;
  no cambia el modo en que el servidor empaqueta los chunks ni garantiza un
  corte a una duración de reloj determinada.
- Los plazos del gateway (120 s por petición) y los límites de contexto se
  citan de la documentación, pero no se negocian desde el cliente.
- `durationMs()` convierte nanosegundos a milisegundos por división exacta; no
  se comprobó si la API redondea o trunca sus contadores internos.
