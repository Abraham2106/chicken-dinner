// Contrato mínimo que cualquier transporte debe cumplir. Se ejecuta contra un
// servidor node:http falso; reproduce la documentación oficial de
// https://docs.ollama.com/api/chat , /api/generate , /api/tags y /api/usage.md .

import assert from 'node:assert/strict';
import { OllamaCloudClient } from '../src/client.ts';
import type { ModelSummary } from '../src/types.ts';

export interface ContractFixture {
  readonly model: string;
  readonly chatText: string;
  readonly generateText: string;
  readonly tags: readonly ModelSummary[];
}

export async function assertClientContract(
  client: OllamaCloudClient,
  fixture: ContractFixture,
): Promise<void> {
  const chat = await client.chat({
    model: fixture.model,
    messages: [{ role: 'user', content: 'hola' }],
    options: { num_ctx: 4096, temperature: 0.2 },
  });
  assert.equal(chat.content, fixture.chatText);
  assert.equal(chat.usage.reported, true);
  assert.equal(chat.usage.promptEvalCachedCount, 8);

  const generated = await client.generate({ model: fixture.model, prompt: 'hola' });
  assert.equal(generated.response, fixture.generateText);
  assert.equal(generated.usage.evalCount, 18);

  const models = await client.tags();
  assert.equal(models.length, fixture.tags.length);
  assert.equal(models[0]?.name, fixture.tags[0]?.name);

  const events: string[] = [];
  for await (const event of client.streamChat({
    model: fixture.model,
    messages: [{ role: 'user', content: 'hola' }],
  })) {
    events.push(event.value.content);
  }
  assert.equal(events.join(''), fixture.chatText);
}
