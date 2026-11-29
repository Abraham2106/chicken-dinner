import { randomUUID } from 'node:crypto';
import type { CheckpointManager, FileStore } from '../../checkpoints/src/index.ts';
export interface SleepRecord {readonly id:string;readonly at:string}
export interface SleepPort {checkpoint(label:string,snapshotJson:string):Promise<SleepRecord>;list():Promise<readonly SleepRecord[]>;read(id:string):Promise<string>}
export function createMemorySleepPort(now:()=>Date=()=>new Date()):SleepPort{const records=new Map<string,{at:string;snapshot:string}>();let seq=0;return {async checkpoint(_label,snapshotJson){const id=`sleep-${++seq}`;const at=now().toISOString();records.set(id,{at,snapshot:snapshotJson});return {id,at};},async list(){return [...records].map(([id,x])=>({id,at:x.at}));},async read(id){const r=records.get(id);if(!r)throw new RangeError(`Checkpoint ${id} desconocido`);return r.snapshot;}};}
export function createCheckpointSleepAdapter(
  manager: CheckpointManager, files: FileStore, now: () => Date = () => new Date(), directory = '/standing/snapshots',
): SleepPort {
  const pathFor = (file: string) => `${directory}/${file}`;
  const indexPath = pathFor('index.json');
  const snapshotKey = (comment: string | null | undefined) => comment?.match(/\[standing-snapshot:([0-9a-f-]{36})\]/)?.[1];
  async function readIndex(): Promise<Record<string, string>> {
    if (!await files.exists(indexPath)) return {};
    const value: unknown = JSON.parse(await files.readText(indexPath));
    if (typeof value !== 'object' || value === null || Array.isArray(value) ||
        Object.values(value).some((path) => typeof path !== 'string')) throw new TypeError('Índice de snapshots inválido');
    return value as Record<string, string>;
  }
  async function standingCheckpoints() {
    const index = await readIndex();
    const recorded = new Map((await manager.ledger()).filter((entry) => entry.action === 'create')
      .map((entry) => [entry.id, entry]));
    return (await manager.list()).flatMap((entry) => {
      const record = recorded.get(entry.id);
      const key = snapshotKey(entry.comment) ?? snapshotKey(record?.comment);
      const path = key === undefined ? undefined : index[key];
      return path === undefined ? [] : [{ id: entry.id, at: entry.createdAt ?? record?.at ?? '', path }];
    }).sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id, 'en', { numeric: true }));
  }
  return {
    async checkpoint(label, snapshotJson) {
      const key = randomUUID();
      const path = pathFor(`${key}.json`);
      await files.writeText(path, snapshotJson);
      const index = await readIndex();
      index[key] = path;
      await files.writeText(indexPath, JSON.stringify(index));
      const cp = await manager.create({ comment: `${label} [standing-snapshot:${key}]`, reason: `snapshot JSON: ${path}`, actor: 'standing' });
      return { id: cp.id, at: cp.createdAt ?? now().toISOString() };
    },
    async list() {
      return (await standingCheckpoints()).map(({ id, at }) => ({ id, at }));
    },
    async read(id) {
      const checkpoint = (await standingCheckpoints()).find((entry) => entry.id === id);
      if (!checkpoint) throw new RangeError(`Snapshot ${id} no disponible en FileStore`);
      return await files.readText(checkpoint.path);
    },
  };
}
