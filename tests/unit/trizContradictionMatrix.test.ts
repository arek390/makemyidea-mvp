import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  getTrizContradictionCell,
  getTrizPrinciplesForContradiction,
  TRIZ_CONTRADICTION_MATRIX,
} from '../../src/lib/triz/trizContradictionMatrix.js'
import { TRIZ_ENGINEERING_PARAMETERS } from '../../src/lib/triz/trizEngineeringParameters.js'

// Independent expected data: raw characters from the geometrically extracted,
// visually reviewed PDF, not values regenerated from the published matrix.
const audit = readFileSync(new URL('../../docs/triz-matrix-validation.md', import.meta.url), 'utf8')
const ledgerBlock = audit.split('<!-- BEGIN TRIZ RAW LEDGER -->\n```json\n')[1].split('\n```')[0]
const sourceLedger: string[][] = JSON.parse(ledgerBlock)
const parameterIds = Array.from({ length: 39 }, (_, index) => index + 1)
const expectedKeys = parameterIds.map(String)

const verifiedCells: Array<[number, number, number[], null | '+']> = [
  [1, 1, [], '+'],
  [1, 2, [], null],
  [1, 3, [15, 8, 29, 34], null],
  [3, 1, [8, 15, 29, 34], null],
  [1, 39, [35, 3, 24, 37], null],
  [39, 1, [35, 26, 24, 37], null],
  [8, 3, [19, 14], null],
  [3, 8, [], null],
  [20, 21, [], null],
  [21, 22, [10, 35, 38], null],
  [22, 21, [3, 38], null],
  [28, 36, [27, 35, 10, 34], null],
  [36, 28, [2, 26, 10, 34], null],
  [38, 39, [5, 12, 35, 26], null],
  [39, 39, [], '+'],
  // All seven source irregularities, including the sole external resolution.
  [1, 38, [26, 35, 18, 19], null],
  [4, 24, [24, 26], null],
  [8, 25, [35, 16, 32, 18], null],
  [18, 35, [15, 1, 1, 19], null],
  [19, 1, [12, 18, 28, 31], null],
  [33, 10, [28, 13, 35], null],
  [34, 1, [2, 27, 35, 11], null],
]

describe('TRIZ contradiction matrix source fidelity', () => {
  it('retains the original reviewed raw ledger, including its line-wrap ambiguity', () => {
    expect(sourceLedger).toHaveLength(39)
    for (const row of sourceLedger) expect(row).toHaveLength(39)
    expect(createHash('sha256').update(JSON.stringify(sourceLedger)).digest('hex')).toBe(
      '7232c30140807b796854c2bfb505d299cc0e024ac8cfb2878cf8ad78b5113e6d',
    )
    expect(sourceLedger[18][0]).toBe('12,18,28,3\n1')
  })

  it('contains exactly 39 explicit rows and 39 explicit cells per row, using only parameter IDs 1–39', () => {
    expect(TRIZ_ENGINEERING_PARAMETERS.map(({ id }) => id)).toEqual(parameterIds)
    expect(Object.keys(TRIZ_CONTRADICTION_MATRIX)).toEqual(expectedKeys)
    let coordinates = 0
    for (const improvingId of parameterIds) {
      const row = TRIZ_CONTRADICTION_MATRIX[improvingId]
      expect(Object.keys(row)).toEqual(expectedKeys)
      for (const worseningId of parameterIds) {
        expect(Object.hasOwn(row, worseningId)).toBe(true)
        coordinates += 1
      }
    }
    expect(coordinates).toBe(1521)
  })

  it('uses only the approved two-field cell shape and integer principle IDs 1–40', () => {
    for (const row of Object.values(TRIZ_CONTRADICTION_MATRIX)) {
      for (const cell of Object.values(row)) {
        expect(Object.keys(cell).sort()).toEqual(['principles', 'sourceMarker'])
        expect(Array.isArray(cell.principles)).toBe(true)
        expect([null, '+']).toContain(cell.sourceMarker)
        for (const principle of cell.principles) {
          expect(Number.isInteger(principle)).toBe(true)
          expect(principle).toBeGreaterThanOrEqual(1)
          expect(principle).toBeLessThanOrEqual(40)
        }
      }
    }
  })

  it('matches every source cell in order, applying only the authorized (19,1) resolution', () => {
    for (const improvingId of parameterIds) {
      for (const worseningId of parameterIds) {
        const raw = sourceLedger[improvingId - 1][worseningId - 1]
        // Ordinary cells retain every printed digit group, including duplicates.
        // The user verified that the final 3 / 1 at (19,1) is a wrapped 31.
        const principles = improvingId === 19 && worseningId === 1
          ? [12, 18, 28, 31]
          : (raw.match(/\d+/g) ?? []).map(Number)
        const expected = { principles, sourceMarker: raw === '+' ? '+' : null }
        const coordinate = `improving=${improvingId}, worsening=${worseningId}`
        expect(TRIZ_CONTRADICTION_MATRIX[improvingId][worseningId], coordinate).toEqual(expected)
        expect(getTrizContradictionCell(improvingId, worseningId), coordinate).toEqual(expected)
        expect(getTrizPrinciplesForContradiction(improvingId, worseningId), coordinate).toEqual(principles)
      }
    }
  })

  it('has exactly 1,248 recommendation cells, 234 blank cells, and 39 plus cells', () => {
    const cells = Object.values(TRIZ_CONTRADICTION_MATRIX).flatMap(Object.values)
    expect(cells).toHaveLength(1521)
    expect(cells.filter(({ principles }) => principles.length > 0)).toHaveLength(1248)
    expect(cells.filter(({ principles, sourceMarker }) => principles.length === 0 && sourceMarker === null))
      .toHaveLength(234)
    expect(cells.filter(({ sourceMarker }) => sourceMarker === '+')).toHaveLength(39)
  })

  it('preserves all diagonal markers and every source blank at its exact coordinate', () => {
    for (const improvingId of parameterIds) {
      for (const worseningId of parameterIds) {
        const raw = sourceLedger[improvingId - 1][worseningId - 1]
        const cell = getTrizContradictionCell(improvingId, worseningId)
        expect(cell.sourceMarker === '+').toBe(improvingId === worseningId)
        expect(cell.sourceMarker === '+').toBe(raw === '+')
        if (raw === '') expect(cell).toEqual({ principles: [], sourceMarker: null })
        if (raw === '+') expect(cell).toEqual({ principles: [], sourceMarker: '+' })
      }
    }
    expect(getTrizPrinciplesForContradiction(1, 1)).toEqual([])
    expect(getTrizPrinciplesForContradiction(1, 2)).toEqual([])
    expect(getTrizContradictionCell(1, 1)).not.toEqual(getTrizContradictionCell(1, 2))
  })

  it.each(verifiedCells)('matches independently inspected coordinate (%i,%i)', (improving, worsening, principles, sourceMarker) => {
    expect(getTrizContradictionCell(improving, worsening)).toEqual({ principles, sourceMarker })
    expect(getTrizPrinciplesForContradiction(improving, worsening)).toEqual(principles)
  })

  it.each([[1, 3], [1, 39], [8, 3], [21, 22], [28, 36]])(
    'retains improving/worsening asymmetry for (%i,%i) and its reverse', (improving, worsening) => {
      expect(getTrizPrinciplesForContradiction(improving, worsening))
        .not.toEqual(getTrizPrinciplesForContradiction(worsening, improving))
    },
  )

  it('preserves repeated principle IDs instead of deduplicating them', () => {
    expect(getTrizPrinciplesForContradiction(18, 35)).toEqual([15, 1, 1, 19])
  })

  it('freezes every level of the exported matrix and lookup results', () => {
    expect(Object.isFrozen(TRIZ_CONTRADICTION_MATRIX)).toBe(true)
    for (const row of Object.values(TRIZ_CONTRADICTION_MATRIX)) {
      expect(Object.isFrozen(row)).toBe(true)
      for (const cell of Object.values(row)) {
        expect(Object.isFrozen(cell)).toBe(true)
        expect(Object.isFrozen(cell.principles)).toBe(true)
      }
    }
    const cell = getTrizContradictionCell(1, 3)
    const principles = getTrizPrinciplesForContradiction(1, 3)
    expect(Reflect.set(TRIZ_CONTRADICTION_MATRIX, '1', {})).toBe(false)
    expect(Reflect.set(TRIZ_CONTRADICTION_MATRIX[1], '3', {})).toBe(false)
    expect(Reflect.set(cell, 'sourceMarker', '+')).toBe(false)
    expect(Reflect.set(cell, 'principles', [])).toBe(false)
    expect(Reflect.set(principles, '0', 40)).toBe(false)
    expect(getTrizPrinciplesForContradiction(1, 3)).toEqual([15, 8, 29, 34])
  })
})

const invalidIds = [
  0, -1, 40, 100, 1.5, 38.5, NaN, Infinity, -Infinity,
  '1', '28', '', null, undefined, true, false, [], [1], {}, 1n, Symbol('1'),
  'constructor', '__proto__', { valueOf: () => 1 },
]

describe.each([
  { name: 'getTrizContradictionCell', lookup: getTrizContradictionCell },
  { name: 'getTrizPrinciplesForContradiction', lookup: getTrizPrinciplesForContradiction },
])('$name input validation', ({ lookup }) => {
  it.each(invalidIds)('rejects invalid improving IDs without coercion (%s)', (invalidId) => {
    expect(() => lookup(invalidId, 1)).toThrow(RangeError)
  })
  it.each(invalidIds)('rejects invalid worsening IDs without coercion (%s)', (invalidId) => {
    expect(() => lookup(1, invalidId)).toThrow(RangeError)
  })
})
