<script setup lang="ts">
export interface SmtpConnectorOption {
  id: number
  name: string
  enabled: boolean
  isDefault: boolean
  fromName: string
  fromEmail: string
}

const model = defineModel<number | ''>({ required: true })
const props = defineProps<{ connectors: SmtpConnectorOption[] }>()
const emit = defineEmits<{ prefill: [sender: { fromName: string; fromEmail: string }] }>()

/** Only on a user change, so opening an email never overwrites its saved sender. */
function prefill(event: Event) {
  const id = Number((event.target as HTMLSelectElement).value)
  const connector = props.connectors.find((c) => (id ? c.id === id : c.isDefault))
  if (connector) emit('prefill', connector)
}
</script>

<template>
  <label class="form-control">
    <span class="label-text mb-1">SMTP connector</span>
    <!-- `''` is submitted as null server-side: project default -->
    <select
      v-model="model"
      name="smtpConnectorId"
      class="select select-bordered w-full"
      @change="prefill"
    >
      <option value="">Project default</option>
      <option v-for="c in connectors" :key="c.id" :value="c.id">
        {{ c.name }}{{ c.enabled ? '' : ' (disabled)' }}
      </option>
    </select>
  </label>
</template>
