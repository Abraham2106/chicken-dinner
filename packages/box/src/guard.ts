// Guardia anti-sobrescritura. Toda petición del cliente pasa por aquí antes de
// tocar el transporte, así que un DELETE o una nueva versión nunca llegan a la red.
// Justificación del plan gratis (1 versión, sin historial):
//   https://developer.box.com/guides/getting-started/free-developer-plan
//   https://developer.box.com/reference/get-files-id-versions
// Referencia del endpoint de nueva versión (lo que se bloquea):
//   https://developer.box.com/reference/post-files-id-content

import { BoxError, BoxForbiddenWrite } from './errors.ts';

// /files/content (archivo NUEVO) NO coincide: no hay segmenteo de id antes de "content".
const OVERWRITE_PATH = /\/files\/[^/]+\/content\/?$/i;

export function pathOf(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch (cause) {
    throw new BoxError('invalid_option', 'URL inválida en guardRequest', { cause });
  }
  return parsed.pathname.replace(/\/+$/, '') || '/';
}

export function isOverwritePath(path: string): boolean {
  const clean = (path.split(/[?#]/, 1)[0] ?? '').replace(/\/+$/, '');
  return OVERWRITE_PATH.test(clean);
}

// Lanza BoxForbiddenWrite; no devuelve boolean para que ningún llamador pueda
// interpretar un rechazo como "no se puede" y seguir con una lista vacía.
export function guardRequest(method: string, url: string): void {
  const path = pathOf(url);
  const verb = method.toUpperCase();

  if (verb === 'DELETE') {
    throw new BoxForbiddenWrite(method, path, 'DELETE está bloqueado por la política anti-sobrescritura');
  }
  if (verb !== 'GET' && verb !== 'HEAD' && isOverwritePath(path)) {
    throw new BoxForbiddenWrite(
      method,
      path,
      'sobrescribir un archivo existente equivale a borrar su contenido en el plan gratis; usa uploadNewFile',
    );
  }
}
