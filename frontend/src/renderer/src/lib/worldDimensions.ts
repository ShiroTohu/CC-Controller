const standardDimensionNames = new Map([
  ['minecraft:overworld', 'Overworld'],
  ['minecraft:the_nether', 'Nether'],
  ['minecraft:the_end', 'The End']
])

export function dimensionName(dimension: string): string {
  return standardDimensionNames.get(dimension) ?? dimension
}

export function isDimensionId(value: unknown): value is string {
  return typeof value === 'string' &&
    value.length <= 100 &&
    /^[a-z0-9_.-]+:[a-z0-9_/.-]+$/.test(value)
}
