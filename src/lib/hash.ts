/** From 0 to 1, always the same for the same pair. */
export function hash(a: number, b: number): number {
  let value = Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263);
  value = Math.imul(value ^ (value >>> 13), 1274126177);
  return ((value ^ (value >>> 16)) >>> 0) / 4294967296;
}
