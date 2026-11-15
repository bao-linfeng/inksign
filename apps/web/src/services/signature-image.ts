import type { PointGroup } from 'signature_pad'

/** Ink colours common on contracts (PRD FR-02). */
export const INK_COLORS = [
  { name: '黑色', value: '#1a1a1a' },
  { name: '蓝色', value: '#1d3b8f' },
] as const

/** Pixel box in an image */
export interface Bounds {
  x: number
  y: number
  width: number
  height: number
}

/** Bounding box of the pixels that are not fully transparent, or `null` for a blank image. */
export function alphaBounds(rgba: Uint8ClampedArray, width: number, height: number): Bounds | null {
  let left = width
  let top = height
  let right = -1
  let bottom = -1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (rgba[(y * width + x) * 4 + 3] === 0)
        continue
      if (x < left)
        left = x
      if (x > right)
        right = x
      if (y < top)
        top = y
      if (y > bottom)
        bottom = y
    }
  }
  return right < 0 ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 }
}

/** Grows `bounds` by `padding` pixels on each side, within the image. */
export function padBounds(bounds: Bounds, padding: number, width: number, height: number): Bounds {
  const x = Math.max(0, bounds.x - padding)
  const y = Math.max(0, bounds.y - padding)
  return {
    x,
    y,
    width: Math.min(width, bounds.x + bounds.width + padding) - x,
    height: Math.min(height, bounds.y + bounds.height + padding) - y,
  }
}

/** Scales a size down (never up) so its longer side is at most `maxSide`. */
export function fitWithin(width: number, height: number, maxSide: number) {
  const scale = Math.min(1, maxSide / Math.max(width, height))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

/**
 * Copies the non-transparent part of `canvas` plus `padding` pixels into a new canvas (PRD FR-03,
 * §4.3: transparent margins go, strokes stay). Returns `null` when nothing was drawn.
 */
export function trimCanvas(canvas: HTMLCanvasElement, padding: number): HTMLCanvasElement | null {
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context)
    return null
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height)
  const bounds = alphaBounds(data, canvas.width, canvas.height)
  if (!bounds)
    return null
  const box = padBounds(bounds, padding, canvas.width, canvas.height)
  const trimmed = document.createElement('canvas')
  trimmed.width = box.width
  trimmed.height = box.height
  trimmed.getContext('2d')!.drawImage(canvas, box.x, box.y, box.width, box.height, 0, 0, box.width, box.height)
  return trimmed
}

export async function canvasToPng(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
  if (!blob)
    throw new Error('Canvas could not be encoded as PNG')
  return new Uint8Array(await blob.arrayBuffer())
}

/** A signature image ready to be placed: transparent PNG bytes and their pixel size. */
export interface SignatureImage {
  pngBytes: Uint8Array
  width: number
  height: number
}

export type SignatureStyle = 'original' | 'natural' | 'business' | 'fluid' | 'artistic'

/** Replayable hand-written stroke data kept for the lifetime of the draw session. */
export interface DrawnStroke {
  points: Array<PointGroup['points'][number]>
  penColor: string
  minWidth: number
  maxWidth: number
  dotSize: number
  velocityFilterWeight: number
  compositeOperation: GlobalCompositeOperation
}

interface BrushStyle {
  smoothing: number
  widthVariation: number
  startScale: number
  endScale: number
  slant: number
  compression: number
  tail: number
}

const BRUSH_STYLES: Record<Exclude<SignatureStyle, 'original'>, BrushStyle> = {
  natural: { smoothing: 0.22, widthVariation: 0.08, startScale: 0.72, endScale: 0.78, slant: 0, compression: 1, tail: 0 },
  business: { smoothing: 0.42, widthVariation: 0.04, startScale: 0.82, endScale: 0.68, slant: 0.018, compression: 0.97, tail: 0 },
  fluid: { smoothing: 0.62, widthVariation: 0.14, startScale: 0.62, endScale: 0.5, slant: 0.006, compression: 1.015, tail: 0.035 },
  artistic: { smoothing: 0.5, widthVariation: 0.22, startScale: 0.48, endScale: 0.38, slant: 0.012, compression: 1.025, tail: 0.055 },
}

function distance(a: PointGroup['points'][number], b: PointGroup['points'][number]) {
  return Math.hypot(b.x - a.x, b.y - a.y)
}

function resample(points: PointGroup['points'], spacing: number) {
  if (points.length < 2)
    return points
  const result = [points[0]!] as PointGroup['points']
  let carry = 0
  for (let index = 1; index < points.length; index++) {
    const start = result.at(-1)!
    const end = points[index]!
    const length = distance(start, end)
    if (length < 0.001)
      continue
    let travelled = spacing - carry
    while (travelled <= length) {
      const amount = travelled / length
      result.push({
        ...end,
        x: start.x + (end.x - start.x) * amount,
        y: start.y + (end.y - start.y) * amount,
        time: start.time + (end.time - start.time) * amount,
      })
      travelled += spacing
    }
    carry = length - (travelled - spacing)
  }
  const last = points.at(-1)!
  if (distance(result.at(-1)!, last) > 0.5)
    result.push(last)
  return result
}

function smooth(points: PointGroup['points'], amount: number) {
  if (points.length < 3 || amount === 0)
    return points
  let current = points
  const passes = amount > 0.5 ? 2 : 1
  for (let pass = 0; pass < passes; pass++) {
    current = current.map((point, index) => {
      if (index === 0 || index === current.length - 1)
        return point
      const previous = current[index - 1]!
      const next = current[index + 1]!
      const weight = amount / (pass + 1)
      return { ...point, x: point.x * (1 - weight) + (previous.x + next.x) * weight / 2, y: point.y * (1 - weight) + (previous.y + next.y) * weight / 2 }
    })
  }
  return current
}

function brushOutline(points: PointGroup['points'], baseWidth: number, settings: BrushStyle) {
  if (points.length === 1)
    return { kind: 'dot' as const, point: points[0]!, radius: baseWidth * settings.endScale / 2 }
  const centerX = (Math.min(...points.map(point => point.x)) + Math.max(...points.map(point => point.x))) / 2
  const centerY = (Math.min(...points.map(point => point.y)) + Math.max(...points.map(point => point.y))) / 2
  const left: Array<{ x: number, y: number }> = []
  const right: Array<{ x: number, y: number }> = []
  for (let index = 0; index < points.length; index++) {
    const point = points[index]!
    const previous = points[Math.max(0, index - 1)]!
    const next = points[Math.min(points.length - 1, index + 1)]!
    const tangentX = next.x - previous.x || 1
    const tangentY = next.y - previous.y
    const tangentLength = Math.hypot(tangentX, tangentY) || 1
    const normalX = -tangentY / tangentLength
    const normalY = tangentX / tangentLength
    const progress = index / (points.length - 1)
    const pressure = Number.isFinite(point.pressure) ? Math.max(0, Math.min(1, point.pressure)) : 0.5
    const endScale = progress < 0.18 ? settings.startScale + (1 - settings.startScale) * progress / 0.18 : progress > 0.82 ? 1 - (1 - settings.endScale) * (progress - 0.82) / 0.18 : 1
    const pressureScale = 1 + (pressure - 0.5) * settings.widthVariation
    const radius = Math.max(0.35, baseWidth * endScale * pressureScale / 2)
    const slantedX = (point.y - centerY) * settings.slant
    const x = centerX + (point.x - centerX) * settings.compression + slantedX
    const y = point.y
    left.push({ x: x + normalX * radius, y: y + normalY * radius })
    right.push({ x: x - normalX * radius, y: y - normalY * radius })
  }
  return { kind: 'outline' as const, left, right }
}

function drawBrush(context: CanvasRenderingContext2D, outline: ReturnType<typeof brushOutline>) {
  context.beginPath()
  if (outline.kind === 'dot') {
    context.arc(outline.point.x, outline.point.y, outline.radius, 0, Math.PI * 2)
    context.fill()
    return
  }
  context.moveTo(outline.left[0]!.x, outline.left[0]!.y)
  for (const point of outline.left.slice(1))
    context.lineTo(point.x, point.y)
  for (const point of [...outline.right].reverse())
    context.lineTo(point.x, point.y)
  context.closePath()
  context.fill()
}

/** Re-renders replayable stroke data locally; no image filters are involved. */
export function stylizeSignature(canvas: HTMLCanvasElement, style: SignatureStyle, strokes: PointGroup[] = []): HTMLCanvasElement {
  if (style === 'original')
    return canvas

  const output = document.createElement('canvas')
  output.width = canvas.width
  output.height = canvas.height
  const context = output.getContext('2d')
  if (!context || !context.save || !context.fill || !context.lineTo)
    return canvas
  if (!strokes.length) {
    context.drawImage(canvas, 0, 0)
    return output
  }
  const ratio = canvas.offsetWidth ? canvas.width / canvas.offsetWidth : 1
  const settings = BRUSH_STYLES[style]
  context.save()
  context.scale(ratio, ratio)
  for (const stroke of strokes) {
    const points = smooth(resample(stroke.points, Math.max(1, (stroke.minWidth + stroke.maxWidth) / 2)), settings.smoothing)
    context.fillStyle = stroke.penColor
    context.globalCompositeOperation = stroke.compositeOperation
    drawBrush(context, brushOutline(points, (stroke.minWidth + stroke.maxWidth) / 2, settings))
  }
  context.restore()
  return output
}

/** Copies replay data so canvas resizing and later UI edits cannot mutate the captured strokes. */
export function cloneDrawnStrokes(strokes: PointGroup[]): DrawnStroke[] {
  return strokes.map(stroke => ({
    ...stroke,
    points: stroke.points.map(point => ({ ...point })),
  }))
}
