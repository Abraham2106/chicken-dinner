// Bloqueo de mutación compartido. Los adapters serializan sus propias
// operaciones, pero dos stores distintos sobre el mismo storage (o sobre la
// misma ruta de archivo) necesitan además serializar el par load→save.

type Queue = <T>(task: () => Promise<T>) => Promise<T>;

const perStorage = new WeakMap<object, Queue>();
const perKey = new Map<string, Queue>();

function createQueue(): Queue {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const result = tail.then(task, task);
    tail = result.then(() => undefined, () => undefined);
    return result;
  };
}

export interface LockableResource {
  readonly name: string;
  readonly lockKey?: string;
}

export function lockFor(resource: LockableResource): Queue {
  if (resource.lockKey !== undefined) {
    const existing = perKey.get(resource.lockKey);
    if (existing !== undefined) return existing;
    const created = createQueue();
    perKey.set(resource.lockKey, created);
    return created;
  }

  const existing = perStorage.get(resource);
  if (existing !== undefined) return existing;
  const created = createQueue();
  perStorage.set(resource, created);
  return created;
}
