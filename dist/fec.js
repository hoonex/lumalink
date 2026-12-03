// Shortened Reed-Solomon code over GF(256), with four parity bytes.
// For these short packets an exhaustive search of two error positions is bounded.
const FEC_EXP = new Uint8Array(512);
const FEC_LOG = new Uint8Array(256);
{
  let value = 1;
  for (let index = 0; index < 255; index++) {
    FEC_EXP[index] = value;
    FEC_LOG[value] = index;
    value <<= 1;
    if (value & 256) value ^= 0x11d;
  }
  for (let index = 255; index < 512; index++) FEC_EXP[index] = FEC_EXP[index - 255];
}
function fecMultiply(a, b) {
  return a && b ? FEC_EXP[FEC_LOG[a] + FEC_LOG[b]] : 0;
}
function fecDivide(a, b) {
  if (!b) throw Error('Invalid error locator');
  return a ? FEC_EXP[(FEC_LOG[a] - FEC_LOG[b] + 255) % 255] : 0;
}
function fecEvaluate(bytes, point) {
  let value = 0;
  for (const byte of bytes) value = fecMultiply(value, point) ^ byte;
  return value;
}
function fecEncode(bytes) {
  let generator = [1];
  for (let root = 0; root < 4; root++) {
    const next = new Array(generator.length + 1).fill(0);
    for (let index = 0; index < generator.length; index++) {
      next[index] ^= generator[index];
      next[index + 1] ^= fecMultiply(generator[index], FEC_EXP[root]);
    }
    generator = next;
  }
  const encoded = [...bytes, 0, 0, 0, 0];
  for (let index = 0; index < bytes.length; index++) {
    const coefficient = encoded[index];
    for (let term = 1; term < generator.length; term++) {
      encoded[index + term] ^= fecMultiply(coefficient, generator[term]);
    }
  }
  return [...bytes, ...encoded.slice(-4)];
}
function fecDecode(input) {
  if (input.length !== 22) return null;
  const bytes = Array.from(input);
  const syndrome = [0, 1, 2, 3].map(index => fecEvaluate(bytes, FEC_EXP[index]));
  if (syndrome.every(value => value === 0)) return bytes.slice(0, -4);
  const locations = bytes.map((_, index) => FEC_EXP[bytes.length - 1 - index]);
  for (let first = 0; first < bytes.length; first++) {
    const x = locations[first];
    if (syndrome.every((value, order) =>
      value === fecMultiply(syndrome[0], FEC_EXP[(FEC_LOG[x] * order) % 255]))) {
      bytes[first] ^= syndrome[0];
      return bytes.slice(0, -4);
    }
    for (let second = first + 1; second < bytes.length; second++) {
      const y = locations[second];
      const a = fecDivide(syndrome[1] ^ fecMultiply(syndrome[0], y), x ^ y);
      const b = syndrome[0] ^ a;
      if (!a || !b) continue;
      const x2 = fecMultiply(x, x), y2 = fecMultiply(y, y);
      if ((fecMultiply(a, x2) ^ fecMultiply(b, y2)) !== syndrome[2]) continue;
      if ((fecMultiply(a, fecMultiply(x2, x)) ^ fecMultiply(b, fecMultiply(y2, y))) !== syndrome[3]) continue;
      bytes[first] ^= a;
      bytes[second] ^= b;
      return bytes.slice(0, -4);
    }
  }
  return null;
}

// Solve for known missing byte positions, with room for one unknown error
// when the four parity symbols still provide enough independent equations.
function fecDecodeErasures(input, missing) {
  if (input.length !== 22 || !missing.length || missing.length > 4 ||
      new Set(missing).size !== missing.length ||
      missing.some(index => !Number.isInteger(index) || index < 0 || index >= input.length)) return null;
  const bytes = Array.from(input);
  for (const index of missing) bytes[index] = 0;
  const syndrome = [0, 1, 2, 3].map(order => fecEvaluate(bytes, FEC_EXP[order]));
  function solve(positions) {
    const size = positions.length;
    const matrix = syndrome.map((value, order) => [
      ...positions.map(index => FEC_EXP[((bytes.length - 1 - index) * order) % 255]), value
    ]);
    for (let column = 0; column < size; column++) {
      const pivot = matrix[column][column];
      // Distinct byte positions give a nonsingular Vandermonde system.
      if (!pivot) return null;
      matrix[column] = matrix[column].map(value => fecDivide(value, pivot));
      for (let row = 0; row < matrix.length; row++) {
        if (row === column) continue;
        const factor = matrix[row][column];
        for (let term = column; term <= size; term++) {
          matrix[row][term] ^= fecMultiply(matrix[column][term], factor);
        }
      }
    }
    if (matrix.slice(size).some(row => row[size])) return null;
    const corrected = bytes.slice();
    positions.forEach((index, row) => { corrected[index] ^= matrix[row][size]; });
    return corrected.slice(0, -4);
  }

  const recovered = solve(missing);
  if (recovered || missing.length > 2) return recovered;
  for (let index = 0; index < bytes.length; index++) {
    if (missing.includes(index)) continue;
    const recoveredWithError = solve([...missing, index]);
    if (recoveredWithError) return recoveredWithError;
  }
  return null;
}
