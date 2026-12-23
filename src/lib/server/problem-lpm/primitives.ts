import { createHash } from 'node:crypto'
export class IntegrityError extends Error {
  readonly code: string
  constructor(code: string) { super(code); this.name = 'IntegrityError'; this.code = code }
}
export function demand(condition: unknown, code: string): asserts condition { if (!condition) throw new IntegrityError(code) }
export function record(value: unknown): asserts value is Record<string, unknown> {
  demand(value !== null && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype, 'INVALID_OBJECT')
}
export function keys(value: unknown, required: string[], optional: string[] = []): asserts value is Record<string, unknown> {
  record(value)
  demand(required.every(k => Object.hasOwn(value, k)) && Object.keys(value).every(k => [...required, ...optional].includes(k)), 'INVALID_FIELDS')
}
export function text(value: unknown): asserts value is string { demand(typeof value === 'string' && value.trim().length > 0 && value.length <= 16000, 'INVALID_TEXT') }
export function identifier(value: unknown): asserts value is string { demand(typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(value) && !Object.hasOwn(Object.prototype, value), 'INVALID_ID') }
export function integer(value: unknown): asserts value is number { demand(Number.isSafeInteger(value) && (value as number) >= 0, 'INVALID_INTEGER') }
export function list(value: unknown): asserts value is unknown[] { demand(Array.isArray(value) && value.length <= 256, 'INVALID_LIST') }
export function oneOf(value: unknown, values: readonly unknown[]) { demand(values.includes(value), 'INVALID_ENUM') }
/** Canonical JSON, rejecting non-JSON values instead of silently dropping them. */
export function canonical(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'number') { demand(Number.isFinite(value), 'INVALID_NUMBER'); return JSON.stringify(value) }
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  record(value)
  return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}'
}
export function hash(value: unknown) { return createHash('sha256').update(canonical(value)).digest('hex') }
export function stableId(...parts: string[]) { return 'lpm_' + hash(parts).slice(0, 40) }
