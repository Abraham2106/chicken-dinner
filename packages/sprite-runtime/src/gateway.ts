// Gateway de connectors de Sprites, para cuando el agente dentro del Sprite
// necesita hablar con un proveedor externo. Referencia:
// https://api.sprites.dev/v1/gateway/<provider>/<connection_id>/<path>
// Docs: https://docs.fly.io/sprites/concepts/connectors.md
// No se envía cabecera Authorization: la credencial vive en el connector y el
// Sprite nunca la ve. Services y Tasks usan el socket local, no este gateway.

import { RuntimeError } from './errors.ts';

export const SPRITES_GATEWAY_BASE = 'https://api.sprites.dev/v1/gateway';

const SEGMENT = /^[A-Za-z0-9_.-]+$/;

export function gatewayRequestHeaders(): Readonly<Record<string, string>> {
  return { 'content-type': 'application/json' };
}

export function spritesGatewayUrl(provider: string, connectionId: string, path: string): string {
  if (!SEGMENT.test(provider)) throw new RuntimeError('invalid_argument', 'provider inválido');
  if (!SEGMENT.test(connectionId)) throw new RuntimeError('invalid_argument', 'connection_id inválido');
  if (!path.startsWith('/')) throw new RuntimeError('invalid_argument', 'path debe empezar con "/"');
  if (/[?#]/.test(path)) throw new RuntimeError('invalid_argument', 'path no admite query ni fragmento');
  const segments = path.split('/').slice(1);
  if (segments.some((segment) => segment.length > 0 && !SEGMENT.test(segment))) {
    throw new RuntimeError('invalid_argument', 'path con segmento inválido');
  }
  return `${SPRITES_GATEWAY_BASE}/${provider}/${connectionId}${path}`;
}
