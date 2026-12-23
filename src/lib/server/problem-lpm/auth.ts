import { randomBytes } from 'node:crypto'
import type { Principal } from './model.ts'
import { demand, hash, text } from './primitives.ts'
const verified = new WeakSet<object>()
function issue(kind: Principal['kind'], subject: string): Principal {
  const principal: Principal = Object.freeze({ kind, subject, verified: true })
  verified.add(principal); return principal
}
/** No caller-supplied user ID is trusted: Supabase must verify the access token. */
export async function authenticateAccount(client: { auth: { getUser(token: string): Promise<{ data: { user: { id: string } | null }; error: unknown }> } }, token: string) {
  text(token)
  const result = await client.auth.getUser(token)
  demand(!result.error && result.data.user?.id, 'UNAUTHENTICATED')
  return issue('user', result.data.user.id)
}
export function createGuestCredential() { return randomBytes(32).toString('hex') }
/** Capability secret is never persisted. HTTP cookie/CSRF wiring is intentionally not exposed yet. */
export function authenticateGuest(secret: string) {
  demand(typeof secret === 'string' && /^[a-f0-9]{64}$/.test(secret), 'UNAUTHENTICATED')
  return issue('guest', hash(['problem-lpm-guest-v1', secret]))
}
export function requirePrincipal(value: Principal) { demand(value && verified.has(value), 'UNAUTHENTICATED') }
