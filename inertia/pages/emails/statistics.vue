<script setup lang="ts">
import { Head } from '@inertiajs/vue3'
import { Link } from '@adonisjs/inertia/vue'
import MetricCard from '~/components/statistics/metric_card.vue'
import ProjectHeading from '~/components/project_heading.vue'

const props = defineProps<{
  project: {
    id: number
    organizationId: number
    name: string
    slug: string
    imageUrl: string | null
  }
  email: { id: number; name: string; subject: string }
  stats: {
    sent: number
    delivered: number
    opened: number
    clicked: number
    bounced: number
    failed: number
    openRate: number
    clickRate: number
  }
}>()

function pct(ratio: number): string {
  return `${(ratio * 100).toFixed(1)}%`
}
</script>

<template>
  <Head :title="`${props.email.name} – Statistics`" />

  <div class="mx-auto px-4 pt-3 pb-10">
    <div class="mb-1 flex items-center justify-between">
      <ProjectHeading :project="project" />
      <Link
        class="btn btn-sm"
        route="emails.index"
        :params="{ organizationId: project.organizationId, projectId: project.id }"
      >
        Back to emails
      </Link>
    </div>

    <h2 class="mb-1 text-xl font-semibold">{{ props.email.name }}</h2>
    <p class="mb-6 opacity-70">{{ props.email.subject }}</p>

    <div class="grid grid-cols-2 gap-3 sm:grid-cols-3">
      <MetricCard label="Sent" :value="props.stats.sent" />
      <MetricCard label="Delivered" :value="props.stats.delivered" />
      <MetricCard label="Opened" :value="props.stats.opened" :hint="pct(props.stats.openRate)" />
      <MetricCard label="Clicked" :value="props.stats.clicked" :hint="pct(props.stats.clickRate)" />
      <MetricCard label="Bounced" :value="props.stats.bounced" />
      <MetricCard label="Failed" :value="props.stats.failed" />
    </div>
  </div>
</template>
