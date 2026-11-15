// @vitest-environment happy-dom
import type { PointGroup } from 'signature_pad'
import { Select } from '@repo/ui/components/select'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { canvasToPng, trimCanvas } from '@/services/signature-image'

import SignatureDrawPad from '../SignatureDrawPad.vue'

const mock = vi.hoisted(() => ({
  strokes: [] as PointGroup[],
  events: {} as Record<string, (event: Event) => void>,
  resize: () => {},
  width: 320,
  height: 256,
  off: vi.fn(),
  disconnect: vi.fn(),
  clear: vi.fn(),
  fromData: vi.fn(),
  instances: [] as { penColor: string, minWidth: number, maxWidth: number, dotSize: number }[],
}))

vi.mock('signature_pad', () => ({
  default: class {
    penColor = '#171717'
    minWidth = 1.5
    maxWidth = 1.5
    dotSize = 1.5
    constructor(_canvas: HTMLCanvasElement, options: Partial<PointGroup>) {
      Object.assign(this, options)
      mock.instances.push(this)
    }

    toData() { return mock.strokes }
    fromData(strokes: PointGroup[]) {
      mock.fromData(strokes)
      mock.strokes = strokes
    }

    clear() {
      mock.clear()
      mock.strokes = []
    }

    isEmpty() { return mock.strokes.length === 0 }
    addEventListener(name: string, listener: (event: Event) => void) { mock.events[name] = listener }
    off = mock.off
  },
}))

vi.mock('@/services/signature-image', async importOriginal => ({
  ...await importOriginal<typeof import('@/services/signature-image')>(),
  trimCanvas: vi.fn(),
  canvasToPng: vi.fn(),
}))

function strokeEvent(name: 'beginStroke' | 'endStroke', source: Event = new PointerEvent(name === 'beginStroke' ? 'pointerdown' : 'pointerup', { pointerId: 7 })) {
  mock.events[name]!(new CustomEvent(name, { detail: { event: source } }))
}

function draw() {
  mock.strokes = [{
    penColor: '#171717',
    minWidth: 1.5,
    maxWidth: 1.5,
    dotSize: 1.5,
    velocityFilterWeight: 0.6,
    compositeOperation: 'source-over',
    points: [{ x: 40, y: 40, time: 10, pressure: 0.5 }, { x: 700, y: 250, time: 20, pressure: 0.7 }],
  }]
  strokeEvent('endStroke')
}

function mountPad() {
  return mount(SignatureDrawPad, {
    global: { stubs: { PopoverContent: { template: '<div><slot /></div>' } } },
  })
}

describe('signatureDrawPad resizing', () => {
  enableAutoUnmount(afterEach)

  beforeEach(() => {
    vi.clearAllMocks()
    mock.strokes = []
    mock.events = {}
    mock.instances = []
    mock.width = 760
    mock.height = 280
    vi.spyOn(HTMLCanvasElement.prototype, 'offsetWidth', 'get').mockImplementation(() => mock.width)
    vi.spyOn(HTMLCanvasElement.prototype, 'offsetHeight', 'get').mockImplementation(() => mock.height)
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ scale: vi.fn() } as unknown as CanvasRenderingContext2D)
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) { mock.resize = callback }
      observe() {}
      disconnect = mock.disconnect
    })
    vi.mocked(trimCanvas).mockReturnValue({ width: 600, height: 200 } as HTMLCanvasElement)
    vi.mocked(canvasToPng).mockResolvedValue(new Uint8Array([137, 80, 78, 71]))
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it('fits landscape strokes into portrait without clipping or distorting, then exports', async () => {
    const wrapper = mountPad()
    draw()
    const original = structuredClone(mock.strokes)
    mock.width = 300
    mock.height = 256
    mock.resize()

    const [first, last] = mock.strokes[0]!.points
    expect(first!.x).toBeGreaterThanOrEqual(5)
    expect(last!.x).toBeLessThanOrEqual(295)
    expect(last!.y).toBeCloseTo(250 * 256 / 280)
    expect((last!.x - first!.x) / (last!.y - first!.y)).toBeCloseTo((660 * 300 / 760) / (210 * 256 / 280))
    expect(mock.strokes[0]!.minWidth).toBeCloseTo(1.5 * Math.min(300 / 760, 256 / 280))
    expect(mock.strokes[0]!.maxWidth).toBeCloseTo(1.5 * Math.min(300 / 760, 256 / 280))
    expect(mock.strokes[0]!.dotSize).toBeCloseTo(1.5 * Math.min(300 / 760, 256 / 280))
    expect(last).toMatchObject({ time: 20, pressure: 0.7 })
    expect(await wrapper.vm.toImage()).toMatchObject({ width: 600, height: 200 })
    expect(trimCanvas).toHaveBeenCalled()

    const fitted = structuredClone(mock.strokes)
    mock.width = 760
    mock.height = 280
    mock.resize()
    for (const [index, point] of mock.strokes[0]!.points.entries()) {
      expect(point.x).toBeCloseTo(original[0]!.points[index]!.x)
      expect(point.y).toBeCloseTo(original[0]!.points[index]!.y)
    }
    expect(mock.strokes[0]!.minWidth).toBeCloseTo(original[0]!.minWidth)
    expect(fitted[0]!.points).not.toEqual(original[0]!.points)
    expect(wrapper.emitted('change')).toEqual([[false]])
  })

  it('ignores hidden tabs and preserves drawing and color through expansion', async () => {
    const wrapper = mountPad()
    draw()
    const original = structuredClone(mock.strokes)
    mock.width = 0
    mock.height = 0
    mock.resize()
    expect(mock.strokes).toEqual(original)
    await wrapper.setProps({ expanded: true })
    mock.width = 800
    mock.height = 300
    mock.resize()
    expect(mock.strokes[0]!.points[0]!.x / mock.width).toBeCloseTo(original[0]!.points[0]!.x / 760)
    expect(mock.strokes[0]!.points[0]!.y / mock.height).toBeCloseTo(original[0]!.points[0]!.y / 280)
    await wrapper.get('[aria-label="蓝色"]').trigger('click')
    expect(mock.strokes[0]!.penColor).not.toBe(original[0]!.penColor)
    const expanded = structuredClone(mock.strokes[0]!.points)
    expect(expanded).not.toEqual(original[0]!.points)
    await wrapper.setProps({ expanded: false })
    mock.width = 760
    mock.height = 280
    mock.resize()
    expect(mock.strokes[0]!.points[0]!.x / mock.width).toBeCloseTo(original[0]!.points[0]!.x / 760)
    expect(mock.strokes[0]!.points[0]!.y / mock.height).toBeCloseTo(original[0]!.points[0]!.y / 280)
    expect(mock.strokes[0]!.points).not.toEqual(expanded)
  })

  it('keeps stroke position proportional when switching between normal and expanded sizes', () => {
    mountPad()
    draw()
    const normal = structuredClone(mock.strokes[0]!)

    mock.width = 1200
    mock.height = 600
    mock.resize()
    const expanded = mock.strokes[0]!
    expect(expanded.points[0]!.x / mock.width).toBeCloseTo(normal.points[0]!.x / 760)
    expect(expanded.points[0]!.y / mock.height).toBeCloseTo(normal.points[0]!.y / 280)

    mock.width = 760
    mock.height = 280
    mock.resize()
    const returned = mock.strokes[0]!
    expect(returned.points[0]!.x / mock.width).toBeCloseTo(normal.points[0]!.x / 760)
    expect(returned.points[0]!.y / mock.height).toBeCloseTo(normal.points[0]!.y / 280)
  })

  it('does not export blank or cleared drawings and releases resize listeners', async () => {
    const wrapper = mountPad()
    expect(await wrapper.vm.toImage()).toBeNull()
    draw()
    await wrapper.vm.$nextTick()
    await wrapper.findAll('button').find(button => button.text() === '清空')!.trigger('click')
    expect(await wrapper.vm.toImage()).toBeNull()
    expect(wrapper.emitted('change')).toEqual([[false], [true]])
    wrapper.unmount()
    expect(mock.off).toHaveBeenCalled()
    expect(mock.disconnect).toHaveBeenCalled()
  })

  it('defers every resize until the active stroke ends and includes points added after resizing', () => {
    const wrapper = mountPad()
    const canvas = wrapper.get('canvas').element
    draw()
    const width = canvas.width
    const original = mock.strokes
    mock.clear.mockClear()
    mock.fromData.mockClear()
    strokeEvent('beginStroke')
    mock.width = 300
    mock.height = 256
    mock.resize()
    mock.resize()

    expect(canvas.width).toBe(width)
    expect(mock.strokes).toBe(original)
    expect(mock.clear).not.toHaveBeenCalled()
    expect(mock.fromData).not.toHaveBeenCalled()
    mock.strokes[0]!.points.push({ x: 740, y: 270, time: 30, pressure: 0.8 })
    strokeEvent('endStroke')

    expect(canvas.width).toBe(600)
    expect(mock.strokes).toHaveLength(1)
    expect(mock.strokes[0]!.points).toHaveLength(3)
    expect(mock.strokes[0]!.points[2]).toMatchObject({ time: 30, pressure: 0.8 })
    expect(mock.strokes[0]!.points[2]!.x).toBeCloseTo(740 * 300 / 760)
    expect(mock.clear).toHaveBeenCalledTimes(1)
    expect(mock.fromData).toHaveBeenCalledTimes(1)
  })

  it('captures the initiating pointer and releases it when the stroke ends', () => {
    const wrapper = mountPad()
    const canvas = wrapper.get('canvas').element
    const setPointerCapture = vi.fn()
    const releasePointerCapture = vi.fn()
    Object.assign(canvas, { setPointerCapture, hasPointerCapture: vi.fn().mockReturnValue(true), releasePointerCapture })
    strokeEvent('beginStroke')
    expect(setPointerCapture).toHaveBeenCalledExactlyOnceWith(7)
    strokeEvent('endStroke')
    expect(releasePointerCapture).toHaveBeenCalledExactlyOnceWith(7)
    wrapper.unmount()
    expect(releasePointerCapture).toHaveBeenCalledTimes(1)
  })

  it('clears existing selection and prevents document selection only while drawing', () => {
    const wrapper = mountPad()
    const removeAllRanges = vi.spyOn(window.getSelection()!, 'removeAllRanges')
    const select = () => {
      const event = new Event('selectstart', { bubbles: true, cancelable: true })
      document.dispatchEvent(event)
      return event.defaultPrevented
    }

    expect(select()).toBe(false)
    strokeEvent('beginStroke')
    expect(removeAllRanges).toHaveBeenCalledTimes(1)
    expect(select()).toBe(true)
    strokeEvent('endStroke')
    expect(select()).toBe(false)
    wrapper.unmount()
  })

  it.each(['touchstart', 'touchmove', 'contextmenu', 'selectstart'])('prevents native %s behavior on the canvas while idle', (type) => {
    const wrapper = mountPad()
    const event = new Event(type, { bubbles: true, cancelable: true })
    wrapper.get('canvas').element.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
  })

  it('disables color, width, clear and expanded mode only during a stroke', async () => {
    const wrapper = mountPad()
    draw()
    strokeEvent('beginStroke')
    await wrapper.vm.$nextTick()
    const controls = () => [
      wrapper.get('.signature-mode-button'),
      wrapper.get('[aria-label="蓝色"]'),
      wrapper.get('[aria-label="笔迹颜色：黑色"]'),
      wrapper.get('[aria-label="笔画粗细"]'),
      wrapper.findAll('button').find(button => button.text() === '清空')!,
    ]
    for (const control of controls())
      expect(control.attributes('disabled')).toBeDefined()
    strokeEvent('endStroke')
    await wrapper.vm.$nextTick()
    for (const control of controls())
      expect(control.attributes('disabled')).toBeUndefined()
  })

  it('releases active capture, disconnects resizing and removes document selection blocking on unmount', () => {
    const wrapper = mountPad()
    const canvas = wrapper.get('canvas').element
    const releasePointerCapture = vi.fn()
    Object.assign(canvas, { setPointerCapture: vi.fn(), hasPointerCapture: () => true, releasePointerCapture })
    const removeListener = vi.spyOn(document, 'removeEventListener')
    strokeEvent('beginStroke')
    wrapper.unmount()

    expect(releasePointerCapture).toHaveBeenCalledExactlyOnceWith(7)
    expect(mock.disconnect).toHaveBeenCalledTimes(1)
    expect(mock.off).toHaveBeenCalledTimes(1)
    expect(removeListener).toHaveBeenCalledWith('selectstart', expect.any(Function), true)
    const selection = new Event('selectstart', { cancelable: true })
    document.dispatchEvent(selection)
    expect(selection.defaultPrevented).toBe(false)
  })

  it('updates existing strokes and the next stroke width without changing points or color', async () => {
    const wrapper = mountPad()
    expect(mock.instances[0]).toMatchObject({ minWidth: 1.5, maxWidth: 1.5, dotSize: 1.5 })
    draw()
    const original = structuredClone(mock.strokes[0]!)
    wrapper.findComponent(Select).vm.$emit('update:modelValue', 5)
    await wrapper.vm.$nextTick()
    expect(mock.instances[0]).toMatchObject({ minWidth: 2.5, maxWidth: 2.5, dotSize: 2.5 })
    expect(mock.strokes[0]).toMatchObject({ minWidth: 2.5, maxWidth: 2.5, dotSize: 2.5, points: original.points, penColor: original.penColor })
    await wrapper.setProps({ expanded: true })
    await wrapper.setProps({ expanded: false })
    expect(wrapper.findComponent(Select).props('modelValue')).toBe(5)
    wrapper.findComponent(Select).vm.$emit('update:modelValue', 2)
    await wrapper.vm.$nextTick()
    expect(mock.strokes[0]).toMatchObject({ minWidth: 1, maxWidth: 1, dotSize: 1, points: original.points })
  })

  it('keeps resized widths proportional when changing thickness and applies a color family to all strokes', async () => {
    const wrapper = mountPad()
    draw()
    mock.width = 300
    mock.height = 128
    mock.resize()
    const fitted = structuredClone(mock.strokes[0]!)
    wrapper.findComponent(Select).vm.$emit('update:modelValue', 5)
    await wrapper.vm.$nextTick()
    expect(mock.strokes[0]!.maxWidth).toBeCloseTo(fitted.maxWidth * 5 / 3)
    await wrapper.get('[aria-label="酒红"]').trigger('click')
    expect(mock.instances[0]!.penColor).toBe('#701a2c')
    expect(mock.strokes[0]).toMatchObject({ penColor: '#701a2c', points: fitted.points })
    expect(await wrapper.vm.toImage()).not.toBeNull()
    await wrapper.findAll('button').find(button => button.text() === '清空')!.trigger('click')
    expect(mock.instances[0]).toMatchObject({ penColor: '#701a2c', minWidth: 2.5 })
    expect(await wrapper.vm.toImage()).toBeNull()
  })
})
