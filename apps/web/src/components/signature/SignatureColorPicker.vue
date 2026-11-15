<script setup lang="ts">
import { Check, ChevronDown } from '@lucide/vue'
import { Button } from '@repo/ui/components/button'
import { Popover, PopoverContent, PopoverTrigger } from '@repo/ui/components/popover'
import { RadioGroup, RadioGroupItem } from '@repo/ui/components/radio-group'
import { computed } from 'vue'

export interface SignatureColorOption {
  name: string
  value: string
}

export interface SignatureColorFamily {
  name: string
  colors: SignatureColorOption[]
}

const props = defineProps<{
  modelValue: string
  families: SignatureColorFamily[]
  disabled?: boolean
}>()

const emit = defineEmits<{ 'update:modelValue': [value: string] }>()

const open = defineModel<boolean>('open', { default: false })
const colorName = computed(() => props.families.flatMap(family => family.colors).find(option => option.value === props.modelValue)?.name)

function updateColor(value: unknown) {
  if (typeof value !== 'string')
    return
  emit('update:modelValue', value)
  open.value = false
}
</script>

<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child>
      <Button class="h-11 gap-1.5 px-2" variant="outline" size="sm" :aria-label="`笔迹颜色：${colorName}`" :disabled="disabled">
        <span class="size-4 rounded-sm border border-black/10" :style="{ backgroundColor: modelValue }" aria-hidden="true" />
        颜色
        <ChevronDown class="size-3" aria-hidden="true" />
      </Button>
    </PopoverTrigger>
    <PopoverContent align="start" side="top" class="w-56 max-w-[calc(100vw-2rem)] p-3">
      <p class="mb-2 text-sm font-medium">
        笔迹颜色
      </p>
      <RadioGroup :model-value="modelValue" class="gap-1" aria-label="笔迹颜色" :disabled="disabled" @update:model-value="updateColor">
        <div v-for="family in families" :key="family.name" class="flex items-center justify-between gap-2">
          <span class="text-xs text-muted-foreground">{{ family.name }}</span>
          <div class="flex">
            <RadioGroupItem
              v-for="option in family.colors"
              :key="option.value"
              :value="option.value"
              :aria-label="option.name"
              :title="option.name"
              class="size-11 rounded-md border-transparent bg-clip-content p-2.5 text-white shadow-none focus-visible:ring-inset"
              :style="{ backgroundColor: option.value }"
            >
              <Check class="size-3.5" aria-hidden="true" />
            </RadioGroupItem>
          </div>
        </div>
      </RadioGroup>
    </PopoverContent>
  </Popover>
</template>
