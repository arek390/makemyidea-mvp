// Numbering and names transcribed from the row labels of
// docs/Contradiction_Matrix.pdf. See docs/triz-matrix-validation.md.
// This catalog has no dependency on either engine's runtime.
export const TRIZ_ENGINEERING_PARAMETERS = Object.freeze([
  { id: 1, name: 'Weight of moving object' },
  { id: 2, name: 'Weight of stationary object' },
  { id: 3, name: 'Length of moving object' },
  { id: 4, name: 'Length of stationary object' },
  { id: 5, name: 'Area of moving object' },
  { id: 6, name: 'Area of stationary object' },
  { id: 7, name: 'Volume of moving object' },
  { id: 8, name: 'Volume of stationary object' },
  { id: 9, name: 'Speed' },
  { id: 10, name: 'Force (Intensity)' },
  { id: 11, name: 'Stress or pressure' },
  { id: 12, name: 'Shape' },
  { id: 13, name: "Stability of the object's composition" },
  { id: 14, name: 'Strength' },
  { id: 15, name: 'Duration of action by moving object' },
  { id: 16, name: 'Duration of action by stationary object' },
  { id: 17, name: 'Temperature' },
  { id: 18, name: 'Illumination Intensity' },
  { id: 19, name: 'Use of energy by moving object' },
  { id: 20, name: 'Use of energy by stationary object' },
  { id: 21, name: 'Power' },
  { id: 22, name: 'Loss of energy' },
  { id: 23, name: 'Loss of substance' },
  { id: 24, name: 'Loss of information' },
  { id: 25, name: 'Loss of time' },
  { id: 26, name: 'Quantity of substance' },
  { id: 27, name: 'Reliability' },
  { id: 28, name: 'Measurement accuracy' },
  { id: 29, name: 'Manufacturing precision' },
  { id: 30, name: 'Object affected harmful factors' },
  { id: 31, name: 'Object-generated harmful factors' },
  { id: 32, name: 'Ease of manufacture' },
  { id: 33, name: 'Ease of operation' },
  { id: 34, name: 'Ease of repair' },
  { id: 35, name: 'Adaptability or versatility' },
  { id: 36, name: 'Device complexity' },
  { id: 37, name: 'Difficulty of detecting and measuring' },
  { id: 38, name: 'Extent of automation' },
  { id: 39, name: 'Productivity' },
].map((parameter) => Object.freeze(parameter)))

/**
 * Return a source parameter without coercing, interpreting, or aliasing its ID.
 * @param {number} id
 * @returns {Readonly<{ id: number, name: string }>}
 * @throws {RangeError} If id is not an integer number in 1–39.
 */
export function getTrizParameter(id) {
  if (!Number.isInteger(id) || id < 1 || id > 39) {
    throw new RangeError('TRIZ parameter ID must be an integer number from 1 to 39.')
  }
  return TRIZ_ENGINEERING_PARAMETERS[id - 1]
}
