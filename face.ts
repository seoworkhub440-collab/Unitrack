export const FACE_MATCH_THRESHOLD = 0.50;
export const DESCRIPTOR_LENGTH = 128;

export function isValidDescriptor(input: unknown): input is number[] {
  if (!Array.isArray(input) || input.length !== DESCRIPTOR_LENGTH) {
    return false;
  }
  for (let i = 0; i < input.length; i++) {
    const val = input[i];
    if (typeof val !== 'number' || !Number.isFinite(val) || Math.abs(val) > 5) {
      return false;
    }
  }
  return true;
}

export function euclideanDistance(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length !== DESCRIPTOR_LENGTH) {
    return Number.POSITIVE_INFINITY;
  }
  let sum = 0;
  for (let i = 0; i < DESCRIPTOR_LENGTH; i++) {
    const diff = a[i] - b[i];
    sum += diff * diff;
  }
  return Math.sqrt(sum);
}

/**
 * Computes minimum Euclidean distance against a student's stored multi-angle descriptors.
 */
export function bestMatchDistance(liveDescriptor: number[], storedDescriptors: unknown): number {
  if (!Array.isArray(storedDescriptors) || storedDescriptors.length === 0) {
    return Number.POSITIVE_INFINITY;
  }
  let best = Number.POSITIVE_INFINITY;
  for (const candidate of storedDescriptors) {
    if (isValidDescriptor(candidate)) {
      const dist = euclideanDistance(liveDescriptor, candidate);
      if (dist < best) best = dist;
    }
  }
  return best;
}

/**
 * Normalizes student full names for exact comparison.
 */
export function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function normalizeRegNumber(reg: string): string {
  return reg.trim().replace(/\s+/g, '').toUpperCase();
}
