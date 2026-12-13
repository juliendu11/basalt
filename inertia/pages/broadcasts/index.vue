<script setup lang="ts">
import { Head } from '@inertiajs/vue3'
import { Form } from '@adonisjs/inertia/vue'
import { ref } from 'vue'
import ProjectHeading from '~/components/project_heading.vue'

type Status = 'draft' | 'scheduled' | 'sending' | 'sent' | 'cancelled'

const props = defineProps<{
  project: {
    id: number
    organizationId: number
    name: string
    slug: string
    imageUrl: string | null
  }
  broadcasts: Array<{
    id: number
    name: string
    status: Status
    scheduledAt: string | null
    recipientsCount: number
    sent: number
    failed: number
    emailName: string | null
    segmentName: string | null
  }>
  emails: Array<{ id: number; name: string }>
  segments: Array<{ id: number; name: string; contactCount: number | null }>
}>()

const BADGES: Record<Status, string> = {
  draft: 'badge-ghost',
  scheduled: 'badge-info',
  sending: 'badge-warning',
  sent: 'badge-success',
  cancelled: 'badge-error',
}

/** `datetime-local` values per broadcast, in the browser's timezone */
const schedule = ref<Record<number, string>>({})

function toIso(value?: string) {
  return value ? new Date(value).toISOString() : ''
}

function confirmAction(event: MouseEvent, message: string) {
  if (!confirm(message)) event.preventDefault()
}

function params(broadcastId: number) {
  return {
    organizationId: props.project.organizationId,
    projectId: props.project.id,
    broadcastId,
  }
}
</script>

<template>
  <Head title="Broadcasts" />

  <div class="mx-auto px-4 pt-3 pb-10">
    <div class="mb-3">
      <ProjectHeading :project="project" />
    </div>

    <Form
      v-slot="{ processing, errors }"
      method="post"
      route="broadcasts.store"
      :params="{ organizationId: project.organizationId, projectId: project.id }"
      class="rounded-box border border-base-200 mb-6 flex flex-wrap items-end gap-3 p-4"
    >
      <label class="flex flex-col gap-1 text-xs">
        Email
        <select name="emailId" class="select select-bordered select-sm" required>
          <option v-for="email in emails" :key="email.id" :value="email.id">
            {{ email.name }}
          </option>
        </select>
      </label>
      <label class="flex flex-col gap-1 text-xs">
        Segment
        <select name="segmentId" class="select select-bordered select-sm" required>
          <option v-for="segment in segments" :key="segment.id" :value="segment.id">
            {{ segment.name }} ({{ segment.contactCount ?? 0 }})
          </option>
        </select>
      </label>
      <label class="flex flex-col gap-1 text-xs">
        Name (optional)
        <input name="name" maxlength="120" class="input input-bordered input-sm" />
      </label>
      <button
        type="submit"
        class="btn btn-primary btn-sm"
        :disabled="processing || !emails.length || !segments.length"
      >
        Create draft
      </button>
      <span v-if="errors.name" class="text-xs text-error">{{ errors.name }}</span>
      <span v-if="!emails.length || !segments.length" class="text-xs opacity-70">
        Create an email and a segment first.
      </span>
    </Form>

    <div
      v-if="broadcasts.length === 0"
      class="rounded-box border border-base-200 p-8 text-center opacity-70"
    >
      No broadcasts yet.
    </div>

    <table v-else class="table">
      <thead>
        <tr>
          <th>Name</th>
          <th>Email</th>
          <th>Segment</th>
          <th>Status</th>
          <th>Sent</th>
          <th></th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="broadcast in broadcasts" :key="broadcast.id">
          <td>{{ broadcast.name }}</td>
          <td>{{ broadcast.emailName ?? 'Deleted' }}</td>
          <td>{{ broadcast.segmentName ?? 'Deleted' }}</td>
          <td>
            <span class="badge badge-sm" :class="BADGES[broadcast.status]">
              {{ broadcast.status }}
            </span>
            <div v-if="broadcast.status === 'scheduled'" class="text-xs opacity-70">
              {{ new Date(broadcast.scheduledAt!).toLocaleString() }}
            </div>
          </td>
          <td>
            <template v-if="broadcast.status !== 'draft' && broadcast.status !== 'scheduled'">
              {{ broadcast.sent }} / {{ broadcast.recipientsCount }}
              <span v-if="broadcast.failed" class="text-error"
                >({{ broadcast.failed }} failed)</span
              >
            </template>
          </td>
          <td class="flex flex-wrap items-center gap-2">
            <template v-if="broadcast.status === 'draft'">
              <Form method="post" route="broadcasts.send" :params="params(broadcast.id)">
                <button
                  type="submit"
                  class="btn btn-xs btn-primary"
                  @click="confirmAction($event, 'Send this email to the whole segment now?')"
                >
                  Send now
                </button>
              </Form>
              <Form
                method="post"
                route="broadcasts.send"
                :params="params(broadcast.id)"
                class="flex items-center gap-1"
              >
                <input
                  v-model="schedule[broadcast.id]"
                  type="datetime-local"
                  aria-label="Send date"
                  class="input input-bordered input-xs"
                  required
                />
                <input type="hidden" name="scheduledAt" :value="toIso(schedule[broadcast.id])" />
                <button type="submit" class="btn btn-xs">Schedule</button>
              </Form>
              <Form method="delete" route="broadcasts.destroy" :params="params(broadcast.id)">
                <button
                  type="submit"
                  class="btn btn-xs btn-error"
                  @click="confirmAction($event, 'Delete this draft?')"
                >
                  Delete
                </button>
              </Form>
            </template>
            <Form
              v-else-if="broadcast.status === 'scheduled' || broadcast.status === 'sending'"
              method="post"
              route="broadcasts.cancel"
              :params="params(broadcast.id)"
            >
              <button
                type="submit"
                class="btn btn-xs btn-error"
                @click="confirmAction($event, 'Cancel the remaining sends?')"
              >
                Cancel
              </button>
            </Form>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
