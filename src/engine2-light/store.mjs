import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

export class LightError extends Error {
  constructor(code) { super(code); this.code = code; }
}
// Local durable adapter. The root is explicitly supplied, never an application database.
// mkdir locks coordinate distinct instances/processes on a local filesystem. Never steal locks.
export class FileSessionStore {
  constructor(root, { lockTimeoutMs = 2000 } = {}) {
    this.root = path.resolve(root);
    this.lockTimeoutMs = lockTimeoutMs;
  }
  paths(id) {
    if (!/^light_[a-f0-9]{64}$/.test(id)) throw new LightError('INVALID_SESSION_ID');
    return { file: path.join(this.root, `${id}.json`), lock: path.join(this.root, `${id}.lock`) };
  }
  async read(id) {
    try { return JSON.parse(await fs.readFile(this.paths(id).file, 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  }
  async transact(id, change) {
    const { file, lock } = this.paths(id);
    await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
    const started = Date.now();
    while (true) {
      try { await fs.mkdir(lock, { mode: 0o700 }); break; }
      catch (error) {
        if (error.code !== 'EEXIST') throw error;
        if (Date.now() - started >= this.lockTimeoutMs) throw new LightError('STORE_BUSY');
        await sleep(10); // Storage mutex only; never a model retry.
      }
    }
    const temporary = `${file}.${randomUUID()}.tmp`;
    try {
      const result = await change(await this.read(id));
      if (result.write !== false) {
        const handle = await fs.open(temporary, 'wx', 0o600);
        try { await handle.writeFile(JSON.stringify(result.state)); await handle.sync(); }
        finally { await handle.close(); }
        await fs.rename(temporary, file);
        const directory = await fs.open(this.root, 'r');
        try { await directory.sync(); } finally { await directory.close(); }
      }
      return structuredClone(result.value);
    } finally {
      await fs.rm(temporary, { force: true });
      await fs.rmdir(lock);
    }
  }
}
