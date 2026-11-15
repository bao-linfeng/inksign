// @vitest-environment happy-dom
import type { SignatureImage } from '@/services/signature-image'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { renderTextSignature } from '@/services/text-signature'

import SignatureColorPicker from '../SignatureColorPicker.vue'
import SignatureTextPad from '../SignatureTextPad.vue'

vi.mock('@/services/text-signature', async importOriginal => ({
  ...await importOriginal<typeof import('@/services/text-signature')>(),
  renderTextSignature: vi.fn(),
}))

const firstImage = { pngBytes: new Uint8Array([1, 2, 3]), width: 240, height: 120 }
const latestImage = { pngBytes: new Uint8Array([4, 5, 6]), width: 360, height: 120 }

function pendingImage() {
  let resolve!: (value: SignatureImage | null) => void
  let reject!: (error: Error) => void
  const promise = new Promise<SignatureImage | null>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('signatureTextPad', () => {
  enableAutoUnmount(afterEach)

  beforeEach(() => {
    vi.mocked(renderTextSignature).mockReset().mockResolvedValue(firstImage)
    let url = 0
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:text-${++url}`)
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  })

  afterEach(() => vi.restoreAllMocks())

  it('starts empty, limits input to 40 characters and renders only nonblank input', async () => {
    const wrapper = mount(SignatureTextPad)
    const input = wrapper.get('input')
    expect(input.attributes('maxlength')).toBe('40')
    expect(input.attributes('autocomplete')).toBe('off')
    expect(renderTextSignature).not.toHaveBeenCalled()
    await input.setValue('   ')
    expect(renderTextSignature).not.toHaveBeenCalled()
    expect(wrapper.emitted('change')!.at(-1)).toEqual([null])

    await input.setValue('张三')
    await flushPromises()
    expect(renderTextSignature).toHaveBeenCalledWith('张三', 'classic', '#1a1a1a')
    expect(wrapper.get('img').attributes('src')).toBe('blob:text-1')
    expect(wrapper.emitted('change')!.at(-1)).toEqual([firstImage])
    const blob = vi.mocked(URL.createObjectURL).mock.calls[0]![0] as Blob
    expect(blob.type).toBe('image/png')
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(firstImage.pngBytes)
  })

  it('disables text, font and color controls when the parent is processing', () => {
    const wrapper = mount(SignatureTextPad, { props: { disabled: true } })
    expect(wrapper.get('input').element.disabled).toBe(true)
    for (const radio of wrapper.findAll('[role="radio"]'))
      expect(radio.attributes('disabled')).toBeDefined()
    expect(wrapper.get('[aria-label="笔迹颜色：黑色"]').attributes('disabled')).toBeDefined()
  })

  it('keeps the newest input when async rendering finishes out of order', async () => {
    const old = pendingImage()
    const latest = pendingImage()
    vi.mocked(renderTextSignature).mockReturnValueOnce(old.promise).mockReturnValueOnce(latest.promise)
    const wrapper = mount(SignatureTextPad)
    await wrapper.get('input').setValue('张')
    await wrapper.get('input').setValue('张三')
    expect(wrapper.get('[aria-live="polite"]').attributes('aria-busy')).toBe('true')
    latest.resolve(latestImage)
    await flushPromises()
    old.resolve(firstImage)
    await flushPromises()

    expect(wrapper.emitted('change')).toEqual([[null], [null], [latestImage]])
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
    expect(wrapper.get('img').attributes('src')).toBe('blob:text-1')
    expect(wrapper.get('[aria-live="polite"]').attributes('aria-busy')).toBe('false')
  })

  it('ignores stale failures without clearing the current preview or showing an error', async () => {
    const old = pendingImage()
    vi.mocked(renderTextSignature).mockReturnValueOnce(old.promise).mockResolvedValueOnce(latestImage)
    const wrapper = mount(SignatureTextPad)
    await wrapper.get('input').setValue('张')
    await wrapper.get('input').setValue('张三')
    await flushPromises()
    old.reject(new Error('old font failed'))
    await flushPromises()

    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.get('img').attributes('src')).toBe('blob:text-1')
    expect(wrapper.emitted('change')!.at(-1)).toEqual([latestImage])
  })

  it('keeps busy state until the newest render finishes even when the old render completes first', async () => {
    const old = pendingImage()
    const latest = pendingImage()
    vi.mocked(renderTextSignature).mockReturnValueOnce(old.promise).mockReturnValueOnce(latest.promise)
    const wrapper = mount(SignatureTextPad)
    await wrapper.get('input').setValue('张')
    await wrapper.get('input').setValue('张三')
    old.resolve(firstImage)
    await flushPromises()
    expect(wrapper.get('[aria-live="polite"]').attributes('aria-busy')).toBe('true')
    expect(URL.createObjectURL).not.toHaveBeenCalled()
    latest.resolve(latestImage)
    await flushPromises()
    expect(wrapper.emitted('change')!.at(-1)).toEqual([latestImage])
  })

  it('clears the previous preview immediately and discards pending results when input is cleared', async () => {
    const pending = pendingImage()
    const wrapper = mount(SignatureTextPad)
    await wrapper.get('input').setValue('张三')
    await flushPromises()
    vi.mocked(renderTextSignature).mockReturnValueOnce(pending.promise)
    await wrapper.get('input').setValue('李四')
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:text-1')
    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.emitted('change')!.at(-1)).toEqual([null])
    await wrapper.get('input').setValue('')
    pending.resolve(latestImage)
    await flushPromises()

    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.get('[aria-live="polite"]').attributes('aria-busy')).toBe('false')
    expect(wrapper.emitted('change')!.at(-1)).toEqual([null])
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
  })

  it('invalidates pending renders during IME composition and generates the committed text', async () => {
    const old = pendingImage()
    vi.mocked(renderTextSignature).mockReturnValueOnce(old.promise).mockResolvedValueOnce(latestImage)
    const wrapper = mount(SignatureTextPad)
    const input = wrapper.get('input')
    await input.setValue('Zhang')
    await input.trigger('compositionstart')
    await input.setValue('张三')
    old.resolve(firstImage)
    await flushPromises()
    expect(renderTextSignature).toHaveBeenCalledTimes(1)
    expect(URL.createObjectURL).not.toHaveBeenCalled()
    expect(wrapper.emitted('change')!.at(-1)).toEqual([null])
    await input.trigger('compositionend')
    await flushPromises()

    expect(renderTextSignature).toHaveBeenLastCalledWith('张三', 'classic', '#1a1a1a')
    expect(wrapper.emitted('change')!.at(-1)).toEqual([latestImage])
  })

  it('invalidates pending work when the font changes', async () => {
    const old = pendingImage()
    vi.mocked(renderTextSignature).mockReturnValueOnce(old.promise).mockResolvedValueOnce(latestImage)
    const wrapper = mount(SignatureTextPad)
    await wrapper.get('input').setValue('张三')
    await wrapper.get('[role="radio"][aria-label="王羲之风"]').trigger('click')
    await flushPromises()
    old.resolve(firstImage)
    await flushPromises()

    expect(renderTextSignature).toHaveBeenLastCalledWith('张三', 'casual', '#1a1a1a')
    expect(wrapper.emitted('change')!.at(-1)).toEqual([latestImage])
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
  })

  it('invalidates pending work when the color changes', async () => {
    const old = pendingImage()
    vi.mocked(renderTextSignature).mockReturnValueOnce(old.promise).mockResolvedValueOnce(latestImage)
    const wrapper = mount(SignatureTextPad)
    await wrapper.get('input').setValue('张三')
    wrapper.getComponent(SignatureColorPicker).vm.$emit('update:modelValue', '#701a2c')
    await flushPromises()
    old.resolve(firstImage)
    await flushPromises()

    expect(renderTextSignature).toHaveBeenLastCalledWith('张三', 'classic', '#701a2c')
    expect(wrapper.emitted('change')!.at(-1)).toEqual([latestImage])
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[aria-label="笔迹颜色：酒红"]').exists()).toBe(true)
  })

  it('cleans failed output, shows a retry action and regenerates the same draft successfully', async () => {
    const wrapper = mount(SignatureTextPad)
    await wrapper.get('input').setValue('张三')
    await flushPromises()
    vi.mocked(renderTextSignature).mockRejectedValueOnce(new Error('font failed')).mockResolvedValueOnce(latestImage)
    await wrapper.get('input').setValue('李四')
    await flushPromises()

    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:text-1')
    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.emitted('change')!.at(-1)).toEqual([null])
    expect(wrapper.get('[role="alert"]').text()).toContain('字体加载或签名生成失败，请重试')
    expect(wrapper.get('[aria-live="polite"]').attributes('aria-busy')).toBe('false')
    await wrapper.get('[role="alert"] button').trigger('click')
    await flushPromises()

    expect(renderTextSignature).toHaveBeenLastCalledWith('李四', 'classic', '#1a1a1a')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.emitted('change')!.at(-1)).toEqual([latestImage])
    expect(wrapper.get('img').attributes('src')).toBe('blob:text-2')
  })

  it('revokes its preview on unmount and discards async results after unmount', async () => {
    const wrapper = mount(SignatureTextPad)
    await wrapper.get('input').setValue('张三')
    await flushPromises()
    wrapper.unmount()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:text-1')

    const pending = pendingImage()
    vi.mocked(renderTextSignature).mockReturnValueOnce(pending.promise)
    const onChange = vi.fn()
    const pendingWrapper = mount(SignatureTextPad, { props: { onChange } })
    await pendingWrapper.get('input').setValue('李四')
    const events = onChange.mock.calls.length
    pendingWrapper.unmount()
    pending.resolve(latestImage)
    await flushPromises()

    expect(onChange).toHaveBeenCalledTimes(events)
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
  })
})
