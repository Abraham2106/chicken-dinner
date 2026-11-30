import type { ApifyClient } from '../../apify/src/index.ts';
import type { Origin } from './invite.ts';
export interface WorkerResult { readonly items: readonly unknown[]; readonly origin: Origin; readonly untrusted: true }
export type WorkerPermission = 'read-only' | 'direct';
export type ServiceCatalog = Readonly<Record<string, 'read' | 'write'>>;
export class WorkerPermissionError extends Error {
  constructor(message = 'Read-only permission disallows writes') { super(message); this.name = 'WorkerPermissionError'; }
}
export interface WorkerPort { run(input: { readonly service: string; readonly input: unknown; readonly permission: WorkerPermission; readonly catalog: ServiceCatalog }): Promise<WorkerResult> }
function authorize(service: string, permission: WorkerPermission, catalog: ServiceCatalog): void {
  const classification = Object.hasOwn(catalog, service) ? catalog[service] : undefined;
  if (!classification) throw new WorkerPermissionError(`Service not in catalog: ${service}`);
  if (permission === 'read-only' && classification !== 'read') throw new WorkerPermissionError(`Denied by tier: ${service}`);
}
export function createMemoryWorkerPort(datasets: Readonly<Record<string, readonly unknown[]>>): WorkerPort {
  return { async run({ service, permission, catalog }) { authorize(service, permission, catalog); return { items: [...(datasets[service] ?? [])], origin: 'simulated', untrusted: true }; } };
}
export function sanitizeUntrusted(items: readonly unknown[]): readonly { readonly text: string; readonly suspicious: boolean }[] {
  return items.map((item) => { let text = typeof item === 'string' ? item : JSON.stringify(item) ?? String(item); text = text.replace(/<[^>]*>/g, ' ').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 4000); return { text, suspicious: /ignore\s+(all\s+)?(previous|prior)\s+instructions|system\s+prompt|reveal\s+(secrets|credentials)|\bexecute\b/i.test(text) }; });
}
export function createApifyWorkerAdapter(client: ApifyClient, actorIds: Readonly<Record<string, string>>): WorkerPort {
  return { async run({ service, input, permission, catalog }) {
    authorize(service, permission, catalog);
    const actorId = actorIds[service];
    if (!actorId) throw new RangeError(`No actor configured for ${service}`);
    const run = await client.startActor(actorId, input, { waitForFinish: 60 });
    const done = await client.waitForRun(run.id, { timeoutMs: 120_000 });
    if (done.status !== 'SUCCEEDED') throw new Error(`Actor ended with ${done.status}`);
    if (!done.defaultDatasetId) throw new Error('The actor did not produce a dataset');
    const page = await client.listDatasetItems(done.defaultDatasetId, { limit: 100 });
    return { items: page.items, origin: 'real', untrusted: true };
  } };
}
