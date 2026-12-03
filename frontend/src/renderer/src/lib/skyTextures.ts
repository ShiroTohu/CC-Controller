import { CanvasTexture, NearestFilter, SRGBColorSpace } from 'three'

function skyTexture(canvas: HTMLCanvasElement): CanvasTexture {
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.magFilter = NearestFilter
  texture.minFilter = NearestFilter
  texture.generateMipmaps = false
  return texture
}

export function skyTextureFromImage(image: ImageBitmap | null): CanvasTexture | undefined {
  if (!image) return
  const canvas = document.createElement('canvas')
  canvas.width = image.width
  canvas.height = image.height
  const context = canvas.getContext('2d')
  try {
    if (!context) return
    context.drawImage(image, 0, 0)
    return skyTexture(canvas)
  } finally {
    image.close()
  }
}

function pixelTexture(rows: string[], palette: Record<string, string>): CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = rows[0].length
  canvas.height = rows.length
  const context = canvas.getContext('2d')!
  rows.forEach((row, y) => {
    for (const [x, pixel] of [...row].entries()) {
      if (pixel === '.') continue
      context.fillStyle = palette[pixel]
      context.fillRect(x, y, 1, 1)
    }
  })
  return skyTexture(canvas)
}

export function defaultSkyTextures(): { sun: CanvasTexture; moon: CanvasTexture } {
  const sun = pixelTexture(
    [
      '............',
      '............',
      '....gggg....',
      '...gYYYYg...',
      '..gYYYYYYg..',
      '..gYYYYYYg..',
      '..gYYYYYYg..',
      '..gOOYYOOg..',
      '...gOOOOg...',
      '....gggg....',
      '............',
      '............'
    ],
    { g: '#db8a3748', Y: '#ffdfa3', O: '#ffbc60' }
  )
  const moon = pixelTexture(
    [
      '............',
      '............',
      '....LLLL....',
      '...LLMLLL...',
      '..LLMMLLLM..',
      '..LLLMLLMM..',
      '..LLLLLMML..',
      '..MMMLMLLM..',
      '...MMLMMd...',
      '....Mddd....',
      '............',
      '............'
    ],
    { L: '#e4edfa', M: '#b6c5dc', d: '#8698b7' }
  )
  return { sun, moon }
}
