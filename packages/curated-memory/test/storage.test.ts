// Contrato de la implementación en memoria del puerto MemoryStorage.

import { createMemoryStorage } from '../src/storage.ts';
import { runStorageContract, type StorageFactory } from './contract.ts';

const makeStorage: StorageFactory = async () => {
  const storage = createMemoryStorage();
  return {
    storage,
    async teardown(): Promise<void> {
      // La memoria no tiene recursos externos que liberar.
    },
  };
};

runStorageContract('memoria', makeStorage);
