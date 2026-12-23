import { createRequire } from 'node:module'
import type { Event, Principal, Receipt, Session, Source } from './model.ts'
import { ENGINE_VERSION, initialSession } from './model.ts'
import type { Commit, LpmRepository } from './repository.ts'
import { canonical, demand, identifier } from './primitives.ts'
import { requirePrincipal } from './auth.ts'
import { applyCommitted } from './reducer.ts'

type Statement = { get(...args: unknown[]): unknown; all(...args: unknown[]): unknown[]; run(...args: unknown[]): { changes: number } }
type Connection = { exec(sql: string): void; prepare(sql: string): Statement; close(): void }
const require = createRequire(import.meta.url)
const Database = require('better-sqlite3') as new (path: string) => Connection
const schema = `
CREATE TABLE IF NOT EXISTS lpm_sessions (
 id TEXT PRIMARY KEY CHECK(id LIKE 'lpm_%'), engine_version TEXT NOT NULL CHECK(engine_version='problem-lpm-v1'),
 owner_kind TEXT NOT NULL CHECK(owner_kind IN ('user','guest')), owner_subject TEXT NOT NULL,
 revision INTEGER NOT NULL CHECK(revision>=0), snapshot TEXT NOT NULL CHECK(json_valid(snapshot))
);
CREATE TABLE IF NOT EXISTS lpm_events (
 session_id TEXT NOT NULL REFERENCES lpm_sessions(id), sequence INTEGER NOT NULL,
 payload TEXT NOT NULL CHECK(json_valid(payload)), PRIMARY KEY(session_id,sequence)
);
CREATE TABLE IF NOT EXISTS lpm_sources (
 session_id TEXT NOT NULL REFERENCES lpm_sessions(id), id TEXT NOT NULL,
 payload TEXT NOT NULL CHECK(json_valid(payload)), PRIMARY KEY(session_id,id)
);
CREATE TABLE IF NOT EXISTS lpm_commands (
 session_id TEXT NOT NULL REFERENCES lpm_sessions(id), command_id TEXT NOT NULL,
 request_hash TEXT NOT NULL, receipt TEXT NOT NULL CHECK(json_valid(receipt)), PRIMARY KEY(session_id,command_id)
);
CREATE TRIGGER IF NOT EXISTS lpm_sources_no_update BEFORE UPDATE ON lpm_sources BEGIN SELECT RAISE(ABORT,'IMMUTABLE_SOURCE'); END;
CREATE TRIGGER IF NOT EXISTS lpm_sources_no_delete BEFORE DELETE ON lpm_sources BEGIN SELECT RAISE(ABORT,'IMMUTABLE_SOURCE'); END;
CREATE TRIGGER IF NOT EXISTS lpm_events_no_update BEFORE UPDATE ON lpm_events BEGIN SELECT RAISE(ABORT,'IMMUTABLE_EVENT'); END;
CREATE TRIGGER IF NOT EXISTS lpm_events_no_delete BEFORE DELETE ON lpm_events BEGIN SELECT RAISE(ABORT,'IMMUTABLE_EVENT'); END;
CREATE TRIGGER IF NOT EXISTS lpm_commands_no_update BEFORE UPDATE ON lpm_commands BEGIN SELECT RAISE(ABORT,'IMMUTABLE_RECEIPT'); END;
CREATE TRIGGER IF NOT EXISTS lpm_commands_no_delete BEFORE DELETE ON lpm_commands BEGIN SELECT RAISE(ABORT,'IMMUTABLE_RECEIPT'); END;
CREATE TRIGGER IF NOT EXISTS lpm_owner_no_update BEFORE UPDATE OF owner_kind,owner_subject,engine_version,id ON lpm_sessions BEGIN SELECT RAISE(ABORT,'IMMUTABLE_SESSION_OWNER'); END;
`
type Row = { engine_version: string; owner_kind: string; owner_subject: string; revision: number; snapshot: string }
/** Durable single-host adapter using the repo's existing SQLite dependency. Never deploy on Vercel /tmp. */
export class SqliteLpmRepository implements LpmRepository {
  private db: Connection
  constructor(filename: string) {
    demand(!process.env.VERCEL, 'SQLITE_NOT_SUPPORTED_ON_VERCEL')
    demand(filename !== ':memory:' && filename.length > 0, 'DURABLE_DATABASE_PATH_REQUIRED')
    this.db = new Database(filename)
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;')
    this.db.exec(schema)
  }
  private transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try { const result = fn(); this.db.exec('COMMIT'); return result } catch (error) { this.db.exec('ROLLBACK'); throw error }
  }
  private owned(owner: Principal, sessionId: string): Row {
    requirePrincipal(owner); identifier(sessionId); demand(sessionId.startsWith('lpm_'), 'ENGINE_VERSION_MISMATCH')
    const row = this.db.prepare('SELECT * FROM lpm_sessions WHERE id=?').get(sessionId) as Row | undefined
    demand(row && row.owner_kind === owner.kind && row.owner_subject === owner.subject, 'SESSION_NOT_ACCESSIBLE')
    demand(row.engine_version === ENGINE_VERSION, 'ENGINE_VERSION_MISMATCH'); return row
  }
  private cached(sessionId: string, commandId: string, requestHash: string): Receipt | null {
    const row = this.db.prepare('SELECT request_hash,receipt FROM lpm_commands WHERE session_id=? AND command_id=?').get(sessionId, commandId) as { request_hash: string; receipt: string } | undefined
    if (!row) return null
    demand(row.request_hash === requestHash, 'COMMAND_ID_CONFLICT'); return JSON.parse(row.receipt) as Receipt
  }
  private snapshot(row: Row, sessionId: string): Session {
    const session = JSON.parse(row.snapshot) as Session
    session.sources = Object.fromEntries(this.db.prepare('SELECT id,payload FROM lpm_sources WHERE session_id=? ORDER BY id').all(sessionId).map(value => {
      const r = value as { id: string; payload: string }; return [r.id, JSON.parse(r.payload) as Source]
    }))
    demand(session.engineVersion === ENGINE_VERSION && session.matrix.matrixRevision === row.revision, 'CORRUPT_SNAPSHOT')
    return session
  }
  private snapshotJson(session: Session) { const { sources: _sources, ...snapshot } = session; return canonical(snapshot) }
  create(owner: Principal, sessionId: string, language: 'pl' | 'en', commandId: string, requestHash: string) {
    requirePrincipal(owner); identifier(sessionId); identifier(commandId); demand(sessionId.startsWith('lpm_'), 'ENGINE_VERSION_MISMATCH')
    return this.transaction(() => {
      const existing = this.db.prepare('SELECT id FROM lpm_sessions WHERE id=?').get(sessionId)
      if (existing) { this.owned(owner, sessionId); const cached = this.cached(sessionId, commandId, requestHash); demand(cached, 'SESSION_ALREADY_EXISTS'); return cached }
      const s = initialSession(sessionId, language)
      const receipt: Receipt = { commandId, requestHash, baseRevision: 0, resultRevision: 0, technicalStatus: 'applied', facilitationStatus: 'not_requested', operations: [], localIds: {} }
      const event: Event = { type: 'created', sequence: 0, engineVersion: ENGINE_VERSION, sessionId, language }
      this.db.prepare('INSERT INTO lpm_sessions VALUES (?,?,?,?,?,?)').run(sessionId, ENGINE_VERSION, owner.kind, owner.subject, 0, this.snapshotJson(s))
      this.db.prepare('INSERT INTO lpm_events VALUES (?,?,?)').run(sessionId, 0, canonical(event))
      this.db.prepare('INSERT INTO lpm_commands VALUES (?,?,?,?)').run(sessionId, commandId, requestHash, canonical(receipt))
      return receipt
    })
  }
  read(owner: Principal, sessionId: string) {
    // One read transaction covers snapshot and originals; no cross-revision reads.
    this.db.exec('BEGIN')
    try { const s = this.snapshot(this.owned(owner, sessionId), sessionId); this.db.exec('COMMIT'); return s } catch (e) { this.db.exec('ROLLBACK'); throw e }
  }
  events(owner: Principal, sessionId: string): Event[] {
    this.owned(owner, sessionId)
    return this.db.prepare('SELECT payload FROM lpm_events WHERE session_id=? ORDER BY sequence').all(sessionId).map(v => JSON.parse((v as { payload: string }).payload) as Event)
  }
  receipts(owner: Principal, sessionId: string): Receipt[] {
    this.owned(owner, sessionId)
    return this.db.prepare('SELECT receipt FROM lpm_commands WHERE session_id=? ORDER BY rowid').all(sessionId).map(v => JSON.parse((v as { receipt: string }).receipt) as Receipt)
  }
  execute(owner: Principal, sessionId: string, commandId: string, requestHash: string, expectedRevision: number, reduce: (session: Session) => Commit) {
    return this.transaction(() => {
      const row = this.owned(owner, sessionId), cached = this.cached(sessionId, commandId, requestHash)
      if (cached) return cached // retry wins over stale baseRevision, after owner check
      demand(row.revision === expectedRevision, 'VERSION_CONFLICT')
      const before = this.snapshot(row, sessionId)
      const commit = reduce(structuredClone(before))
      demand(commit.event.type === 'committed' && commit.event.commandId === commandId && commit.session.matrix.sessionId === sessionId
        && commit.session.matrix.matrixRevision === row.revision + 1 && commit.session.engineVersion === ENGINE_VERSION, 'INVALID_COMMIT')
      demand(commit.receipt.commandId === commandId && commit.receipt.requestHash === requestHash
        && canonical(commit.receipt) === canonical(commit.event.receipt)
        && canonical(applyCommitted(before, commit.event)) === canonical(commit.session), 'INVALID_COMMIT')
      const changed = this.db.prepare('UPDATE lpm_sessions SET revision=?,snapshot=? WHERE id=? AND revision=?').run(commit.session.matrix.matrixRevision, this.snapshotJson(commit.session), sessionId, row.revision)
      demand(changed.changes === 1, 'VERSION_CONFLICT')
      this.db.prepare('INSERT INTO lpm_events VALUES (?,?,?)').run(sessionId, commit.event.sequence, canonical(commit.event))
      for (const c of commit.event.changes) if (c.kind === 'source') this.db.prepare('INSERT INTO lpm_sources VALUES (?,?,?)').run(sessionId, c.value.id, canonical(c.value))
      this.db.prepare('INSERT INTO lpm_commands VALUES (?,?,?,?)').run(sessionId, commandId, requestHash, canonical(commit.receipt))
      return commit.receipt
    })
  }
  close() { this.db.close() }
}
