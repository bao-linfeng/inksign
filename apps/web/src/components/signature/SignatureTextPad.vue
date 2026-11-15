<script setup lang="ts">
import type { SignatureImage } from '@/services/signature-image'
import type { TextSignatureStyle } from '@/services/text-signature'
import { Alert, AlertDescription } from '@repo/ui/components/alert'
import { Button } from '@repo/ui/components/button'
import { Input } from '@repo/ui/components/input'
import { Label } from '@repo/ui/components/label'
import { RadioGroup, RadioGroupItem } from '@repo/ui/components/radio-group'
import { Spinner } from '@repo/ui/components/spinner'
import { onBeforeUnmount, ref, watch } from 'vue'

import { INK_COLORS } from '@/services/signature-image'
import { renderTextSignature, TEXT_SIGNATURE_MAX_LENGTH, TEXT_SIGNATURE_STYLES } from '@/services/text-signature'

import SignatureColorPicker from './SignatureColorPicker.vue'

const props = defineProps<{ disabled?: boolean }>()
const emit = defineEmits<{ change: [image: SignatureImage | null], text: [value: string] }>()
const text = ref('')
const style = ref<TextSignatureStyle>('classic')
const color = ref<string>(INK_COLORS[0].value)
const previewUrl = ref<string | null>(null)
const busy = ref(false)
const error = ref(false)
const composing = ref(false)
const families = [{ name: '签名', colors: [...INK_COLORS, { name: '酒红', value: '#701a2c' }] }]
let revision = 0

function releasePreview() {
  if (previewUrl.value)
    URL.revokeObjectURL(previewUrl.value)
  previewUrl.value = null
}

async function update() {
  const current = ++revision
  emit('text', text.value)
  emit('change', null)
  releasePreview()
  error.value = false
  busy.value = false
  if (composing.value || !text.value.trim())
    return
  busy.value = true
  try {
    const image = await renderTextSignature(text.value, style.value, color.value)
    if (current !== revision)
      return
    if (image)
      previewUrl.value = URL.createObjectURL(new Blob([image.pngBytes as BlobPart], { type: 'image/png' }))
    emit('change', image)
  }
  catch {
    if (current === revision)
      error.value = true
  }
  finally {
    if (current === revision)
      busy.value = false
  }
}

watch([text, style, color, composing], () => void update(), { flush: 'sync' })
onBeforeUnmount(() => {
  revision++
  releasePreview()
})
</script>

<template>
  <div class="flex flex-col gap-4">
    <div class="space-y-2">
      <Label for="text-signature-value">姓名或签名文字</Label>
      <Input id="text-signature-value" v-model="text" :maxlength="TEXT_SIGNATURE_MAX_LENGTH" :disabled="props.disabled" autocomplete="off" spellcheck="false" class="h-11 text-base" placeholder="例如：张三 / Zhang San" @compositionstart="composing = true" @compositionend="composing = false" />
      <p class="text-xs text-muted-foreground">
        输入最多 40 个字符，选择喜欢的书法风格。仅在本机处理。
      </p>
    </div>
    <RadioGroup v-model="style" class="grid grid-cols-3 gap-2" aria-label="文字签名书法风格" :disabled="props.disabled">
      <label v-for="option in TEXT_SIGNATURE_STYLES" :key="option.value" class="flex min-h-16 cursor-pointer items-start gap-2 rounded-lg border p-2.5 has-focus-visible:ring-2 has-focus-visible:ring-ring" :class="style === option.value ? 'border-primary bg-muted' : 'border-border hover:bg-muted/60'">
        <RadioGroupItem :value="option.value" :aria-label="option.name" class="mt-0.5 shrink-0" />
        <span class="min-w-0">
          <span class="block text-sm font-medium">{{ option.name }}</span>
          <span class="mt-1 block text-xs text-muted-foreground">{{ option.description }}</span>
        </span>
      </label>
    </RadioGroup>
    <div class="flex items-center gap-3">
      <SignatureColorPicker v-model="color" :families="families" :disabled="props.disabled" />
      <p class="text-xs text-muted-foreground">
        书法家名称是审美参考，字体首次选择时从本站本地加载。
      </p>
    </div>
    <div class="grid min-h-40 place-items-center overflow-hidden rounded-lg border bg-white p-4" :aria-busy="busy" aria-live="polite">
      <img v-if="previewUrl" :src="previewUrl" alt="文字签名预览" class="max-h-32 max-w-full object-contain">
      <span v-else-if="busy" class="flex items-center gap-2 text-sm text-gray-500"><Spinner aria-hidden="true" />正在生成签名…</span>
      <span v-else class="text-sm text-gray-500">{{ error ? '暂未生成签名' : '输入文字，预览你的签名' }}</span>
    </div>
    <Alert v-if="error" variant="destructive">
      <AlertDescription class="flex flex-wrap items-center gap-2">
        字体加载或签名生成失败，请重试。
        <Button variant="outline" size="sm" :disabled="props.disabled" @click="update">
          重试
        </Button>
      </AlertDescription>
    </Alert>
    <p class="text-xs leading-relaxed text-muted-foreground">
      这是基于书法风格字体生成的视觉签名外观，不是书法家真迹或数字签名。生僻字可能使用设备备用字体，请确认预览后使用。
    </p>
  </div>
</template>
