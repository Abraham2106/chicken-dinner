import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export type Origin = 'real' | 'seeded' | 'simulated';
export interface Invite { readonly ownerId: string; readonly agentId: string; readonly services: readonly string[]; readonly capUsd: number; readonly expiresAt: string; readonly origin: Origin }
export type InviteResult = { readonly ok: true; readonly invite: Invite } | { readonly ok: false; readonly reason: 'unknown' | 'expired' | 'wrong-service' | 'tampered' };
export interface InvitePort { issue(input: Omit<Invite, 'origin'>): Promise<{ readonly token: string; readonly invite: Invite }>; verify(token: string, options: { readonly service: string; readonly now: number | Date }): Promise<InviteResult> }
export function createMemoryInvitePort(secret = randomBytes(32)): InvitePort {
  const invites = new Map<string, Invite>();
  const sign = (payload: string) => createHmac('sha256', secret).update(payload).digest('base64url');
  return {
    async issue(input) {
      const invite: Invite = { ...input, services: [...input.services], origin: 'simulated' };
      const payload = Buffer.from(JSON.stringify(invite)).toString('base64url');
      const token = `${payload}.${sign(payload)}`;
      invites.set(token, invite);
      return { token, invite };
    },
    async verify(token, options) {
      const [payload, signature, extra] = token.split('.');
      if (payload === undefined || signature === undefined || extra !== undefined) return { ok: false, reason: 'unknown' };
      const expected = Buffer.from(sign(payload)); const actual = Buffer.from(signature);
      if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return invites.has(token) ? { ok: false, reason: 'tampered' } : { ok: false, reason: 'tampered' };
      const invite = invites.get(token); if (invite === undefined) return { ok: false, reason: 'unknown' };
      const now = options.now instanceof Date ? options.now.getTime() : options.now;
      if (now >= Date.parse(invite.expiresAt)) return { ok: false, reason: 'expired' };
      if (!invite.services.includes(options.service)) return { ok: false, reason: 'wrong-service' };
      return { ok: true, invite };
    },
  };
}
