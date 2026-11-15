import type { SignatureImage } from './signature-image'

import { canvasToPng, fitWithin, INK_COLORS } from './signature-image'

export const TEXT_SIGNATURE_MAX_LENGTH = 40
export const TEXT_SIGNATURE_STYLES = [
  { value: 'classic', name: '赵孟頫风', description: '行楷 · 圆润温和', family: 'InkSign Ma Shan Zheng', file: 'MaShanZheng-Regular.ttf' },
  { value: 'casual', name: '王羲之风', description: '行书 · 秀逸流畅', family: 'InkSign Long Cang', file: 'LongCang-Regular.ttf' },
  { value: 'formal', name: '怀素风', description: '行草 · 洒脱连贯', family: 'InkSign Zhi Mang Xing', file: 'ZhiMangXing-Regular.ttf' },
  { value: 'mi-fu', name: '米芾意趣', description: '行书 · 灵动洒脱', family: 'InkSign Liu Jian Mao Cao', file: 'LiuJianMaoCao-Regular.ttf' },
  { value: 'su-shi', name: '苏轼意趣', description: '行楷 · 自然率真', family: 'InkSign ZCOOL Xiao Wei', file: 'ZCOOLXiaoWei-Regular.ttf' },
  { value: 'seal-inspired', name: '金石古意', description: '古雅 · 醒目独特', family: 'InkSign ZCOOL QingKe HuangYou', file: 'ZCOOLQingKeHuangYou-Regular.ttf' },
] as const

export type TextSignatureStyle = typeof TEXT_SIGNATURE_STYLES[number]['value']

const fonts = new Map<TextSignatureStyle, Promise<void>>()

async function loadFont(style: TextSignatureStyle) {
  let loading = fonts.get(style)
  if (!loading) {
    const { family, file } = TEXT_SIGNATURE_STYLES.find(option => option.value === style)!
    loading = (async () => {
      const face = new FontFace(family, `url("${import.meta.env.BASE_URL}fonts/signatures/${file}")`)
      await face.load()
      document.fonts.add(face)
    })().catch((error) => {
      fonts.delete(style)
      throw error
    })
    fonts.set(style, loading)
  }
  await loading
}

export async function renderTextSignature(text: string, style: TextSignatureStyle, color: string = INK_COLORS[0].value): Promise<SignatureImage | null> {
  const value = text.trim().replace(/\s+/g, ' ')
  if (!value)
    return null
  if (Array.from(value).length > TEXT_SIGNATURE_MAX_LENGTH)
    throw new RangeError('签名文字最多 40 个字符')
  await loadFont(style)
  const { family } = TEXT_SIGNATURE_STYLES.find(option => option.value === style)!
  const size = 72
  const padding = 12
  const font = `${size}px "${family}"`
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')
  if (!context)
    throw new Error('Canvas 2D is not available')
  context.font = font
  context.textAlign = 'left'
  context.textBaseline = 'alphabetic'
  const metrics = context.measureText(value)
  const left = Math.max(0, metrics.actualBoundingBoxLeft)
  const right = Math.max(metrics.width, metrics.actualBoundingBoxRight)
  const ascent = Math.max(0, metrics.actualBoundingBoxAscent)
  const descent = Math.max(0, metrics.actualBoundingBoxDescent)
  const width = Math.ceil(left + right + padding * 2)
  const height = Math.ceil(ascent + descent + padding * 2)
  const pixels = fitWithin(width * 2, height * 2, 4096)
  canvas.width = pixels.width
  canvas.height = pixels.height
  context.scale(pixels.width / width, pixels.height / height)
  context.font = font
  context.textAlign = 'left'
  context.textBaseline = 'alphabetic'
  context.fillStyle = color
  context.fillText(value, padding + left, padding + ascent)
  return { pngBytes: await canvasToPng(canvas), width: canvas.width, height: canvas.height }
}
