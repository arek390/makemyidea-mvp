import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { builtinModules } from 'node:module';

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export async function dependencyAudit(entry, repo) {
  const sourceSha256 = {}, edges = [], builtins = new Set(builtinModules);
  const visit = async file => {
    file = await fs.realpath(file);
    const relative = path.relative(repo, file);
    if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('DEPENDENCY_OUTSIDE_REPOSITORY');
    if (Object.hasOwn(sourceSha256, relative)) return;
    const source = await fs.readFile(file, 'utf8');
    sourceSha256[relative] = sha256(source);
    if (/\bimport\s*\(/.test(source)) throw new Error('DYNAMIC_IMPORT_REQUIRES_AUDIT');
    const specifiers = [
      ...source.matchAll(/^\s*import\s+(?:[^;'"`]+?\s+from\s+)?['"]([^'"]+)['"]/gm),
      ...source.matchAll(/^\s*export\s+(?:\*|\{[^}]*\})\s+from\s+['"]([^'"]+)['"]/gm),
    ].map(match => match[1]);
    for (const specifier of specifiers) {
      if (specifier.startsWith('node:') || builtins.has(specifier)) continue;
      if (!specifier.startsWith('.')) throw new Error('EXTERNAL_DEPENDENCY_REQUIRES_AUDIT');
      const resolved = path.resolve(path.dirname(file), specifier);
      edges.push({ from: relative, specifier, resolved: path.relative(repo, resolved) });
      await visit(resolved);
    }
  };
  await visit(entry);
  return { entry: path.relative(repo, entry),
    sourceSha256: Object.fromEntries(Object.entries(sourceSha256).sort(([a], [b]) => a.localeCompare(b))),
    edges: edges.sort((a, b) => `${a.from}:${a.specifier}`.localeCompare(`${b.from}:${b.specifier}`)),
  };
}
