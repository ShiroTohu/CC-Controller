export function isDimensionId(value: unknown): value is string {
  return typeof value === 'string' &&
    value.length <= 100 &&
    /^[a-z0-9_.-]+:[a-z0-9_/.-]+$/.test(value)
}
