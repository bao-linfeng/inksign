// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { encodePng } from '../../../tests/helpers/png'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('renderTextSignature', () => {
  const metrics = { width: 100, actualBoundingBoxLeft: 7, actualBoundingBoxRight: 110, actualBoundingBoxAscent: 51, actualBoundingBoxDescent: 13 }
  const context = {
    font: '',
    fillStyle: '',
    textAlign: '',
    textBaseline: '',
    measureText: vi.fn(() => metrics),
    scale: vi.fn(),
    fillText: vi.fn(),
  }
  const fontLoad = vi.fn<() => Promise<unknown>>()
  const addFont = vi.fn()
  const fontFace = vi.fn(class {
    load = fontLoad
  })
  let fontsDescriptor: PropertyDescriptor | undefined

  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    metrics.width = 100
    metrics.actualBoundingBoxLeft = 7
    metrics.actualBoundingBoxRight = 110
    metrics.actualBoundingBoxAscent = 51
    metrics.actualBoundingBoxDescent = 13
    fontLoad.mockResolvedValue(undefined)
    fontsDescriptor = Object.getOwnPropertyDescriptor(document, 'fonts')
    Object.defineProperty(document, 'fonts', { configurable: true, value: { add: addFont } })
    vi.stubGlobal('FontFace', fontFace)
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, callback) {
      const png = encodePng(this.width, this.height, () => [0, 0, 0, 0])
      callback(new Blob([png as BlobPart], { type: 'image/png' }))
    })
  })

  afterEach(() => {
    if (fontsDescriptor)
      Object.defineProperty(document, 'fonts', fontsDescriptor)
    else
      Reflect.deleteProperty(document, 'fonts')
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('waits for the font to load and register before measuring, sharing an in-flight load', async () => {
    const loading = deferred<void>()
    fontLoad.mockReturnValue(loading.promise)
    const { renderTextSignature } = await import('../text-signature')
    const first = renderTextSignature('张三', 'classic')
    const second = renderTextSignature('李四', 'classic')
    await Promise.resolve()

    expect(fontFace).toHaveBeenCalledTimes(1)
    expect(addFont).not.toHaveBeenCalled()
    expect(context.measureText).not.toHaveBeenCalled()
    loading.resolve()
    await Promise.all([first, second])

    expect(addFont).toHaveBeenCalledTimes(1)
    expect(addFont.mock.invocationCallOrder[0]).toBeLessThan(context.measureText.mock.invocationCallOrder[0]!)
    expect(context.measureText.mock.calls).toEqual([['张三'], ['李四']])
    await renderTextSignature('王五', 'classic')
    expect(fontFace).toHaveBeenCalledTimes(1)
  })

  it('loads each bundled font from a static same-origin URL without including signature text', async () => {
    const { renderTextSignature, TEXT_SIGNATURE_STYLES } = await import('../text-signature')
    const text = '私人姓名 ?&张三'
    for (const style of TEXT_SIGNATURE_STYLES)
      await renderTextSignature(text, style.value)

    expect(fontFace).toHaveBeenCalledTimes(TEXT_SIGNATURE_STYLES.length)
    for (const [index, call] of fontFace.mock.calls.entries()) {
      const [family, source] = call as unknown as [string, string]
      expect(family).toBe(TEXT_SIGNATURE_STYLES[index]!.family)
      const match = /^url\("([^"]+)"\)$/.exec(source)!
      expect(match).not.toBeNull()
      const url = new URL(match[1]!, window.location.href)
      expect(url.origin).toBe(window.location.origin)
      expect(url.pathname).toBe(`${import.meta.env.BASE_URL}fonts/signatures/${TEXT_SIGNATURE_STYLES[index]!.file}`)
      expect(url.search).toBe('')
      expect(url.hash).toBe('')
      expect(source).not.toContain(text)
      expect(source).not.toContain(encodeURIComponent(text))
    }
  })

  it('returns no image for whitespace and rejects more than 40 Unicode characters before loading fonts', async () => {
    const { renderTextSignature, TEXT_SIGNATURE_MAX_LENGTH } = await import('../text-signature')
    expect(TEXT_SIGNATURE_MAX_LENGTH).toBe(40)
    expect(await renderTextSignature(' \n\t　', 'classic')).toBeNull()
    await expect(renderTextSignature('张'.repeat(41), 'classic')).rejects.toThrow('最多 40 个字符')
    await expect(renderTextSignature('𠮷'.repeat(41), 'classic')).rejects.toBeInstanceOf(RangeError)
    expect(fontFace).not.toHaveBeenCalled()
    expect(context.measureText).not.toHaveBeenCalled()

    expect(await renderTextSignature('𠮷'.repeat(40), 'classic')).not.toBeNull()
    expect(context.measureText).toHaveBeenCalledWith('𠮷'.repeat(40))
  })

  it('normalizes whitespace and uses glyph overhangs and descent with padding at twice the size', async () => {
    const { renderTextSignature } = await import('../text-signature')
    const result = await renderTextSignature('  张三\n\t Zhang  San  ', 'classic', '#701a2c')

    expect(context.measureText).toHaveBeenCalledWith('张三 Zhang San')
    expect(result).toMatchObject({ width: 282, height: 176 })
    expect(context.scale).toHaveBeenCalledWith(2, 2)
    expect(context.fillText).toHaveBeenCalledWith('张三 Zhang San', 19, 63)
    expect(context).toMatchObject({ font: '72px "InkSign Ma Shan Zheng"', fillStyle: '#701a2c', textAlign: 'left', textBaseline: 'alphabetic' })
    const png = result!.pngBytes
    expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
    const header = new DataView(png.buffer, png.byteOffset, png.byteLength)
    expect(header.getUint32(16)).toBe(result!.width)
    expect(header.getUint32(20)).toBe(result!.height)
  })

  it.each([
    { width: 2024, right: 2000, ascent: 51, expectedWidth: 4096, expectedHeight: 176 },
    { width: 5000, right: 5100, ascent: 51, expectedWidth: 4096, expectedHeight: 70 },
    { width: 100, right: 110, ascent: 5000, expectedWidth: 109, expectedHeight: 4096 },
  ])('bounds both PNG dimensions to 4096 while preserving scale ($expectedWidth × $expectedHeight)', async ({ width, right, ascent, expectedWidth, expectedHeight }) => {
    metrics.width = width
    metrics.actualBoundingBoxLeft = 0
    metrics.actualBoundingBoxRight = right
    metrics.actualBoundingBoxAscent = ascent
    const { renderTextSignature } = await import('../text-signature')
    const image = await renderTextSignature('张三', 'casual')

    expect(image).toMatchObject({ width: expectedWidth, height: expectedHeight })
    const [xScale, yScale] = context.scale.mock.calls[0] as unknown as [number, number]
    expect(xScale).toBeLessThanOrEqual(2)
    expect(yScale).toBeLessThanOrEqual(2)
    expect(xScale).toBeCloseTo(yScale, 2)
  })

  it('uses advance width when it exceeds the painted right edge and ignores negative left overhang', async () => {
    metrics.actualBoundingBoxLeft = -9
    metrics.actualBoundingBoxRight = 80
    const { renderTextSignature } = await import('../text-signature')
    expect(await renderTextSignature('Zhang', 'formal')).toMatchObject({ width: 248, height: 176 })
    expect(context.fillText).toHaveBeenCalledWith('Zhang', 12, 63)
  })

  it('evicts failed font loads so the same style can be retried', async () => {
    fontLoad.mockRejectedValueOnce(new Error('font unavailable'))
    const { renderTextSignature } = await import('../text-signature')
    await expect(renderTextSignature('张三', 'classic')).rejects.toThrow('font unavailable')
    expect(context.measureText).not.toHaveBeenCalled()
    expect(addFont).not.toHaveBeenCalled()

    expect(await renderTextSignature('张三', 'classic')).not.toBeNull()
    expect(fontFace).toHaveBeenCalledTimes(2)
    expect(addFont).toHaveBeenCalledTimes(1)
  })

  it('rejects unavailable canvas and PNG encoding failures instead of returning an unusable image', async () => {
    const { renderTextSignature } = await import('../text-signature')
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValueOnce(null)
    await expect(renderTextSignature('张三', 'classic')).rejects.toThrow('Canvas 2D is not available')
    vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementationOnce(callback => callback(null))
    await expect(renderTextSignature('张三', 'classic')).rejects.toThrow('could not be encoded as PNG')
    expect(await renderTextSignature('张三', 'classic')).not.toBeNull()
  })
})
