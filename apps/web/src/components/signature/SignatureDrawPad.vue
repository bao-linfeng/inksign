<script setup lang="ts">
import type { SignatureImage, SignatureStyle } from '@/services/signature-image'
import { Check, Eraser, Maximize2, Smartphone } from '@lucide/vue'
import { Button } from '@repo/ui/components/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@repo/ui/components/select'

import SignaturePad from 'signature_pad'
import { onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import { canvasToPng, cloneDrawnStrokes, INK_COLORS as COLORS, stylizeSignature, trimCanvas } from '@/services/signature-image'

import SignatureColorPicker from './SignatureColorPicker.vue'

const emit = defineEmits<{ change: [empty: boolean] }>()
const expanded = defineModel<boolean>('expanded', { default: false })

/** CSS pixels kept around the strokes when trimming (PRD FR-03: 8–16 px) */
const TRIM_PADDING = 12
const COLOR_FAMILIES = [
  { name: '墨色', colors: [COLORS[0], { name: '石墨', value: '#374151' }, { name: '墨灰', value: '#52525b' }] },
  { name: '蓝色', colors: [{ name: '藏蓝', value: '#172554' }, COLORS[1], { name: '靛蓝', value: '#3155a4' }] },
  { name: '红色', colors: [{ name: '酒红', value: '#701a2c' }, { name: '朱红', value: '#a32929' }, { name: '赭红', value: '#9a452f' }] },
]
const PEN_WIDTHS = [
  { name: '细', value: 2 },
  { name: '标准', value: 3 },
  { name: '粗', value: 5 },
]

const canvas = useTemplateRef('canvas')
const color = ref<string>(COLORS[0].value)
const penWidth = ref(3)
const empty = ref(true)
const drawing = ref(false)
const style = ref<SignatureStyle>('original')
const previewUrl = ref<string | null>(null)
const STYLE_OPTIONS: Array<{ value: SignatureStyle, name: string, description: string }> = [
  { value: 'original', name: '原笔迹', description: '保留原始手写' },
  { value: 'natural', name: '自然', description: '平滑但保留结构' },
  { value: 'business', name: '商务', description: '均匀、紧凑、利落' },
  { value: 'fluid', name: '流畅', description: '舒展起收笔' },
  { value: 'artistic', name: '艺术', description: '强调首尾与笔势' },
]

let pad: SignaturePad | undefined
let resizeObserver: ResizeObserver | undefined
let capturedPointer: number | undefined
/** Backing-store scale: at least 2× so the signature stays sharp when zoomed in the PDF */
let ratio = 2
let renderRevision = 0
let rawStrokes: ReturnType<typeof cloneDrawnStrokes> = []
let displayScaleX = 1
let displayScaleY = 1
let displayWidthScale = 1
let displayDx = 0
let displayDy = 0
let layoutWidth = 0
let layoutHeight = 0
let renderedStyle: SignatureStyle = 'original'

/** Matches the backing store to the displayed size, keeping what was drawn. */
function fitCanvas() {
  const el = canvas.value
  if (!el || !pad || el.offsetWidth === 0 || el.offsetHeight === 0)
    return
  if (drawing.value)
    return
  ratio = Math.max(window.devicePixelRatio || 1, 2)
  const width = Math.round(el.offsetWidth * ratio)
  const height = Math.round(el.offsetHeight * ratio)
  if (el.width === width && el.height === height)
    return
  const previousWidth = layoutWidth || el.offsetWidth
  const previousHeight = layoutHeight || el.offsetHeight
  const resizeScaleX = previousWidth ? el.offsetWidth / previousWidth : 1
  const resizeScaleY = previousHeight ? el.offsetHeight / previousHeight : 1
  const baseScaleX = displayScaleX * resizeScaleX
  const baseScaleY = displayScaleY * resizeScaleY
  const baseWidthScale = Math.min(baseScaleX, baseScaleY)
  const resizeWidthScale = baseWidthScale / displayWidthScale
  let strokes = cloneDrawnStrokes(pad.toData()).map(group => ({
    ...group,
    minWidth: group.minWidth * resizeWidthScale,
    maxWidth: group.maxWidth * resizeWidthScale,
    dotSize: group.dotSize * resizeWidthScale,
    points: group.points.map(point => ({ ...point, x: point.x * resizeScaleX, y: point.y * resizeScaleY })),
  }))
  const points = strokes.flatMap(group => group.points)
  let fitScale = 1
  let dx = 0
  let dy = 0
  if (points.length) {
    const { minX, maxX, minY, maxY } = points.reduce((bounds, point) => ({
      minX: Math.min(bounds.minX, point.x),
      maxX: Math.max(bounds.maxX, point.x),
      minY: Math.min(bounds.minY, point.y),
      maxY: Math.max(bounds.maxY, point.y),
    }), { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity })
    const padding = Math.max(...strokes.map(group => group.maxWidth), 3) + 2
    fitScale = Math.min(1, (el.offsetWidth - 2 * padding) / (maxX - minX || 1), (el.offsetHeight - 2 * padding) / (maxY - minY || 1))
    dx = Math.max(padding - minX * fitScale, Math.min(0, el.offsetWidth - padding - maxX * fitScale))
    dy = Math.max(padding - minY * fitScale, Math.min(0, el.offsetHeight - padding - maxY * fitScale))
    strokes = strokes.map(group => ({
      ...group,
      minWidth: group.minWidth * fitScale,
      maxWidth: group.maxWidth * fitScale,
      dotSize: group.dotSize * fitScale,
      points: group.points.map(point => ({ ...point, x: point.x * fitScale + dx, y: point.y * fitScale + dy })),
    }))
  }
  displayScaleX = baseScaleX * fitScale
  displayScaleY = baseScaleY * fitScale
  displayWidthScale = baseWidthScale * fitScale
  displayDx = dx
  displayDy = dy
  layoutWidth = el.offsetWidth
  layoutHeight = el.offsetHeight
  el.width = width
  el.height = height
  el.getContext('2d')!.scale(ratio, ratio)
  pad.clear()
  pad.fromData(strokes)
  renderedStyle = 'original'
  if (style.value !== 'original' && strokes.length)
    void updatePreview()
}

function preventSelection(event: Event) {
  if (drawing.value)
    event.preventDefault()
}

function beginStroke(event: Event) {
  drawing.value = true
  window.getSelection()?.removeAllRanges()
  const source = (event as CustomEvent<{ event: Event }>).detail.event
  if (window.PointerEvent && source instanceof PointerEvent && canvas.value?.setPointerCapture) {
    canvas.value.setPointerCapture(source.pointerId)
    capturedPointer = source.pointerId
  }
}

function releasePointer() {
  if (capturedPointer !== undefined && canvas.value?.hasPointerCapture(capturedPointer))
    canvas.value.releasePointerCapture(capturedPointer)
  capturedPointer = undefined
}

function clear() {
  renderRevision++
  rawStrokes = []
  renderedStyle = 'original'
  pad?.clear()
  void updatePreview()
  empty.value = true
  emit('change', true)
}

async function updatePreview() {
  if (!pad || pad.isEmpty() || !canvas.value) {
    renderRevision++
    if (previewUrl.value)
      URL.revokeObjectURL(previewUrl.value)
    previewUrl.value = null
    return
  }
  const strokes = cloneDrawnStrokes(pad.toData())
  if (style.value === 'original') {
    if (renderedStyle !== 'original') {
      pad.clear()
      pad.fromData(strokes)
    }
    renderedStyle = 'original'
    if (previewUrl.value)
      URL.revokeObjectURL(previewUrl.value)
    previewUrl.value = null
    return
  }
  const revision = ++renderRevision
  const source = stylizeSignature(canvas.value, style.value, strokes)
  if (source !== canvas.value) {
    const context = canvas.value.getContext('2d')
    if (context?.setTransform && context.clearRect && context.drawImage) {
      context.save?.()
      context.setTransform(1, 0, 0, 1, 0, 0)
      context.clearRect(0, 0, canvas.value.width, canvas.value.height)
      context.drawImage(source, 0, 0)
      context.restore?.()
    }
  }
  renderedStyle = style.value
  const blob = await new Promise<Blob | null>(resolve => source.toBlob(resolve, 'image/png'))
  if (!blob || revision !== renderRevision || pad.isEmpty())
    return
  const nextUrl = URL.createObjectURL(blob)
  if (previewUrl.value)
    URL.revokeObjectURL(previewUrl.value)
  previewUrl.value = nextUrl
}

function selectStyle(value: SignatureStyle) {
  if (drawing.value || style.value === value)
    return
  style.value = value
  void updatePreview()
}

watch(color, (value) => {
  if (!pad)
    return
  pad.penColor = value
  // Recolour what is already drawn, so one signature has one colour
  rawStrokes = rawStrokes.map(group => ({ ...group, penColor: value }))
  pad.fromData(pad.toData().map(group => ({ ...group, penColor: value })))
  void updatePreview()
})

watch(penWidth, (value, previous) => {
  if (!pad)
    return
  const radius = value / 2
  pad.minWidth = radius
  pad.maxWidth = radius
  pad.dotSize = radius
  const scale = value / previous
  rawStrokes = rawStrokes.map(group => ({
    ...group,
    minWidth: group.minWidth * scale,
    maxWidth: group.maxWidth * scale,
    dotSize: group.dotSize * scale,
  }))
  pad.fromData(pad.toData().map(group => ({
    ...group,
    minWidth: group.minWidth * scale,
    maxWidth: group.maxWidth * scale,
    dotSize: group.dotSize * scale,
  })))
  void updatePreview()
})

onMounted(() => {
  const radius = penWidth.value / 2
  pad = new SignaturePad(canvas.value!, { penColor: color.value, minWidth: radius, maxWidth: radius, dotSize: radius, velocityFilterWeight: 0.6, throttle: 0, minDistance: 1 })
  pad.addEventListener('beginStroke', beginStroke)
  pad.addEventListener('endStroke', () => {
    drawing.value = false
    releasePointer()
    const current = cloneDrawnStrokes(pad!.toData())
    if (!rawStrokes.length) {
      rawStrokes = current
    }
    else {
      rawStrokes = current.map(group => ({
        ...group,
        minWidth: group.minWidth / displayWidthScale,
        maxWidth: group.maxWidth / displayWidthScale,
        dotSize: group.dotSize / displayWidthScale,
        points: group.points.map(point => ({ ...point, x: (point.x - displayDx) / displayScaleX, y: (point.y - displayDy) / displayScaleY })),
      }))
    }
    fitCanvas()
    void updatePreview()
    empty.value = pad!.isEmpty()
    emit('change', empty.value)
  })
  document.addEventListener('selectstart', preventSelection, true)
  fitCanvas()
  // The dialog animates in, so the size is known only after the first layout
  resizeObserver = new ResizeObserver(fitCanvas)
  resizeObserver.observe(canvas.value!)
})

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  document.removeEventListener('selectstart', preventSelection, true)
  releasePointer()
  pad?.off()
  if (previewUrl.value)
    URL.revokeObjectURL(previewUrl.value)
})

/** The drawing as a trimmed transparent PNG, or `null` when nothing was drawn. */
async function toImage(): Promise<SignatureImage | null> {
  if (!pad || pad.isEmpty() || !canvas.value)
    return null
  const stylized = stylizeSignature(canvas.value, style.value, cloneDrawnStrokes(pad.toData()))
  const trimmed = trimCanvas(stylized, Math.round(TRIM_PADDING * ratio))
  if (!trimmed)
    return null
  return { pngBytes: await canvasToPng(trimmed), width: trimmed.width, height: trimmed.height }
}

defineExpose({ toImage })
</script>

<template>
  <div class="signature-draw-pad flex flex-col gap-3" :class="expanded && 'min-h-0 flex-1'">
    <div class="flex shrink-0 items-center justify-between gap-2">
      <div v-if="expanded" class="min-w-0">
        <p class="font-medium">
          手写签名
        </p>
        <p class="signature-rotate-hint flex items-center gap-1 text-xs text-muted-foreground">
          <Smartphone class="size-3.5 shrink-0" aria-hidden="true" />
          将手机横过来，书写更舒展
        </p>
      </div>
      <p v-else class="text-xs text-muted-foreground">
        横屏书写更舒展
      </p>
      <Button class="signature-mode-button relative shrink-0" :variant="expanded ? 'default' : 'outline'" size="sm" :aria-expanded="expanded" :disabled="drawing" @click="expanded = !expanded">
        <Check v-if="expanded" aria-hidden="true" />
        <Maximize2 v-else aria-hidden="true" />
        {{ expanded ? '完成书写' : '全屏书写' }}
      </Button>
    </div>
    <div class="relative overflow-hidden rounded-lg border bg-white" :class="expanded && 'min-h-0 flex-1'">
      <canvas
        ref="canvas"
        class="block w-full touch-none select-none"
        :class="expanded ? 'absolute inset-0 h-full' : 'h-[clamp(8rem,calc(100svh-30rem),16rem)] sm:h-60'"
        aria-label="手写签名区域"
        @touchstart.prevent
        @touchmove.prevent
        @contextmenu.prevent
        @selectstart.prevent
      />
      <!-- Signing line as a guide; not part of the image -->
      <div class="pointer-events-none absolute inset-x-8 bottom-12 border-b border-dashed border-border" aria-hidden="true" />
      <p v-if="empty" class="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 text-center text-sm text-muted-foreground">
        在此处手写签名
      </p>
    </div>

    <div class="flex shrink-0 flex-wrap items-center gap-2 px-0.5 py-1">
      <SignatureColorPicker v-model="color" :families="COLOR_FAMILIES" :disabled="drawing" />
      <Select v-model="penWidth" :disabled="drawing">
        <SelectTrigger aria-label="笔画粗细" class="min-w-0 px-2 data-[size=default]:h-11">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem v-for="option in PEN_WIDTHS" :key="option.value" :value="option.value" class="min-h-11">
            {{ option.name }} · {{ option.value }}px
          </SelectItem>
        </SelectContent>
      </Select>
      <Button class="ml-auto h-11 px-2" variant="ghost" size="sm" :disabled="empty || drawing" @click="clear">
        <Eraser aria-hidden="true" />
        清空
      </Button>
    </div>
    <div v-if="!empty" class="signature-style-panel rounded-lg border border-border/70 bg-muted/30 p-3">
      <div class="mb-2 flex items-center justify-between gap-3">
        <div>
          <p class="text-sm font-medium">
            笔迹美化
          </p>
          <p class="text-xs text-muted-foreground">
            仅在本机处理，不改变你的笔画结构
          </p>
        </div>
        <img v-if="previewUrl" :src="previewUrl" alt="签名美化预览" class="h-9 max-w-32 object-contain">
      </div>
      <div class="grid grid-cols-2 gap-1.5 sm:grid-cols-5" role="radiogroup" aria-label="签名风格">
        <button
          v-for="option in STYLE_OPTIONS"
          :key="option.value"
          type="button"
          class="signature-style-option rounded-md border px-2 py-1.5 text-left transition-colors"
          :class="style === option.value ? 'border-primary bg-background shadow-sm' : 'border-transparent hover:bg-background/70'"
          role="radio"
          :aria-checked="style === option.value"
          :disabled="drawing"
          @click="selectStyle(option.value)"
        >
          <span class="block text-xs font-medium">{{ option.name }}</span>
          <span class="block truncate text-[10px] text-muted-foreground">{{ option.description }}</span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.signature-draw-pad {
  -webkit-user-select: none;
  user-select: none;
  -webkit-touch-callout: none;
}

.signature-mode-button {
  height: 2rem;
  font-size: 0.875rem;
}

.signature-style-option:focus-visible {
  outline: 2px solid hsl(var(--ring));
  outline-offset: 2px;
}

@media (pointer: coarse) {
  .signature-mode-button::after {
    position: absolute;
    inset: -6px 0;
    content: '';
  }
}

@media (orientation: landscape) {
  .signature-rotate-hint {
    display: none;
  }
}
</style>
