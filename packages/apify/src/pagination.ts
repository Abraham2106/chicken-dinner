// Paginación reutilizable de datasets (offset/limit, sin cursor en la API REST).
// La usan tanto el cliente HTTP como el fake de testing para que la semántica
// de fin de lista y la guardia anti-bucle sean idénticas.
// Referencia: https://docs.apify.com/api/v2/dataset-items-get

import { ApifyError } from './errors.ts';
import type { DatasetPage, IterateItemsOptions, ListItemsOptions } from './types.ts';
import { requireLimit, requireOffset } from './validation.ts';

export async function* iterateDatasetItems<T>(
  list: (datasetId: string, options: ListItemsOptions) => Promise<DatasetPage<T>>,
  datasetId: string,
  options: IterateItemsOptions = {},
  defaultPageSize = 100,
): AsyncIterableIterator<T> {
  const size = requireLimit(options.pageSize, defaultPageSize, 1000);
  const maxPages = options.maxPages ?? 10_000;
  if (!Number.isInteger(maxPages) || maxPages < 1) {
    throw new ApifyError('invalid_option', 'maxPages debe ser entero >= 1');
  }
  const maxItems = options.maxItems;
  if (maxItems !== undefined && (!Number.isInteger(maxItems) || maxItems < 0)) {
    throw new ApifyError('invalid_option', 'maxItems debe ser entero >= 0');
  }
  let offset = requireOffset(options.startOffset);
  let emitted = 0;

  for (let page = 0; page < maxPages; page += 1) {
    if (maxItems !== undefined && emitted >= maxItems) return;
    const wanted = maxItems === undefined ? size : Math.min(size, maxItems - emitted);
    const result = await list(datasetId, { ...options, offset, limit: wanted });
    for (const item of result.items) {
      if (maxItems !== undefined && emitted >= maxItems) return;
      yield item;
      emitted += 1;
    }
    if (result.items.length === 0) return;
    if (result.total !== null && offset + result.items.length >= result.total) return;
    offset += result.items.length;
  }
  throw new ApifyError('api', `el dataset ${datasetId} excedió maxPages=${maxPages}`);
}
