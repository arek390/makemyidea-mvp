import type { Event, Principal, Receipt, Session } from './model.ts'
export type RepositoryResult<T> = T | Promise<T>
export type Commit = { session: Session; event: Event; receipt: Receipt }
/** Atomic callback must be synchronous and contain no provider/network calls. */
export interface LpmRepository {
  create(owner: Principal, sessionId: string, language: 'pl' | 'en', commandId: string, requestHash: string): RepositoryResult<Receipt>
  read(owner: Principal, sessionId: string): RepositoryResult<Session>
  events(owner: Principal, sessionId: string): RepositoryResult<Event[]>
  receipts(owner: Principal, sessionId: string): RepositoryResult<Receipt[]>
  execute(owner: Principal, sessionId: string, commandId: string, requestHash: string, expectedRevision: number, reduce: (session: Session) => Commit): RepositoryResult<Receipt>
  close(): void | Promise<void>
}
