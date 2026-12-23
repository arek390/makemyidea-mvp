import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { expect, it } from 'vitest'

it('V2 entry points and every local transitive dependency are independent of Engine2', () => {
  const root = process.cwd()
  const visited = new Set<string>()
  const visit = (file: string, chain: string[]) => {
    if (visited.has(file)) return
    visited.add(file)
    const relative = path.relative(root, file)
    expect(relative, [...chain, relative].join(' -> ')).not.toMatch(/engine[_-]?2|(?:^|\/)triz(?:\/|$)/i)
    if (!/\.[cm]?[jt]sx?$/.test(file)) return
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
    const imports: string[] = []
    const walk = (node: ts.Node) => {
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) imports.push(node.moduleSpecifier.text)
      if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
        expect(node.arguments[0] && ts.isStringLiteral(node.arguments[0]), 'Dynamic imports must have a statically auditable path').toBe(true)
        if (ts.isStringLiteral(node.arguments[0])) imports.push(node.arguments[0].text)
      }
      ts.forEachChild(node, walk)
    }
    walk(source)
    for (const specifier of imports) {
      expect(specifier).not.toMatch(/engine[_-]?2|(?:^|\/)triz(?:\/|$)/i)
      if (!specifier.startsWith('.')) continue
      const base = path.resolve(path.dirname(file), specifier)
      const resolved = [base, ...['.ts', '.tsx', '.js', '.mjs', '/index.ts', '/index.js'].map((ext) => base + ext)].find(existsSync)
      expect(resolved, `${relative}: unresolved import ${specifier}`).toBeTruthy()
      visit(resolved!, [...chain, relative])
    }
  }
  for (const directory of ['src/makemyproblem-v2', 'src/lib/server/makemyproblem-v2']) {
    for (const file of readdirSync(directory)) visit(path.resolve(directory, file), [])
  }
  visit(path.resolve('api/problem_v2.js'), [])
  expect(visited.size).toBeGreaterThan(10)
})
