import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  getTrizParameter,
  TRIZ_ENGINEERING_PARAMETERS,
} from '../../src/lib/triz/trizEngineeringParameters.js'

// Independently checked against all 39 numbered PDF row labels.
const sourceNames = [
  'Weight of moving object',
  'Weight of stationary object',
  'Length of moving object',
  'Length of stationary object',
  'Area of moving object',
  'Area of stationary object',
  'Volume of moving object',
  'Volume of stationary object',
  'Speed',
  'Force (Intensity)',
  'Stress or pressure',
  'Shape',
  "Stability of the object's composition",
  'Strength',
  'Duration of action by moving object',
  'Duration of action by stationary object',
  'Temperature',
  'Illumination Intensity',
  'Use of energy by moving object',
  'Use of energy by stationary object',
  'Power',
  'Loss of energy',
  'Loss of substance',
  'Loss of information',
  'Loss of time',
  'Quantity of substance',
  'Reliability',
  'Measurement accuracy',
  'Manufacturing precision',
  'Object affected harmful factors',
  'Object-generated harmful factors',
  'Ease of manufacture',
  'Ease of operation',
  'Ease of repair',
  'Adaptability or versatility',
  'Device complexity',
  'Difficulty of detecting and measuring',
  'Extent of automation',
  'Productivity',
]

describe('PDF engineering parameter catalog', () => {
  it('is tied to the reviewed source PDF; replacing it requires a new source review', () => {
    const pdf = readFileSync(new URL('../../docs/Contradiction_Matrix.pdf', import.meta.url))
    expect(createHash('sha256').update(pdf).digest('hex')).toBe(
      'bb449a4e80ce290eced450e3ce6c19f486f9c7859a4f080e49a8a2642975c1d5',
    )
  })

  it('contains exactly 39 parameters with unique, complete IDs 1–39', () => {
    const ids = TRIZ_ENGINEERING_PARAMETERS.map(({ id }) => id)
    expect(TRIZ_ENGINEERING_PARAMETERS).toHaveLength(39)
    expect(new Set(ids).size).toBe(39)
    expect(ids).toEqual(Array.from({ length: 39 }, (_, index) => index + 1))
  })

  it('preserves every numbered source name and exposes only id and name', () => {
    expect(TRIZ_ENGINEERING_PARAMETERS).toEqual(
      sourceNames.map((name, index) => ({ id: index + 1, name })),
    )
  })

  it('looks up every parameter by its explicit PDF ID', () => {
    for (let id = 1; id <= 39; id += 1) {
      expect(getTrizParameter(id)).toEqual({ id, name: sourceNames[id - 1] })
    }
  })

  it.each([
    0, -1, 40, 100, 1.5, 38.5, NaN, Infinity, -Infinity,
    '1', '28', '', null, undefined, true, false, [], [1], {}, 1n, Symbol('1'),
  ])('rejects invalid IDs without coercion (%s)', (id) => {
    expect(() => getTrizParameter(id)).toThrow(RangeError)
  })

  it('prevents a consumer from changing source names or catalog membership', () => {
    const parameter = getTrizParameter(28)
    expect(Object.isFrozen(TRIZ_ENGINEERING_PARAMETERS)).toBe(true)
    expect(TRIZ_ENGINEERING_PARAMETERS.every(Object.isFrozen)).toBe(true)
    expect(Reflect.set(parameter, 'name', 'Changed')).toBe(false)
    expect(Reflect.set(TRIZ_ENGINEERING_PARAMETERS, '0', parameter)).toBe(false)
    expect(getTrizParameter(28).name).toBe('Measurement accuracy')
    expect(getTrizParameter(1).name).toBe('Weight of moving object')
  })
})
