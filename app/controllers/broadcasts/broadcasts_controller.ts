import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import Broadcast from '#models/broadcast'
import Email from '#models/email'
import Segment from '#models/segment'
import BusinessRuleViolation from '#exceptions/business_rule_violation'
import EmailPolicy from '#policies/email_policy'
import BroadcastService from '#services/broadcasts/broadcast_service'
import { createBroadcastValidator, sendBroadcastValidator } from '#validators/broadcast'
import ProjectTransformer from '#transformers/project_transformer'

/** Same permission matrix as emails (`EmailPolicy`): viewers are read-only. */
@inject()
export default class BroadcastsController {
  constructor(protected broadcastService: BroadcastService) {}

  async index({ project, inertia }: HttpContext) {
    const [broadcasts, emails, segments] = await Promise.all([
      Broadcast.query()
        .withScopes((scopes) => scopes.forProject(project))
        .orderBy('id', 'desc'),
      Email.query()
        .withScopes((scopes) => scopes.forProject(project))
        .orderBy('name', 'asc'),
      Segment.query()
        .withScopes((scopes) => scopes.forProject(project))
        .orderBy('name', 'asc'),
    ])

    const counts = await db
      .from('email_deliveries')
      .where('project_id', project.id)
      .whereNotNull('broadcast_id')
      .groupBy('broadcast_id')
      .select('broadcast_id')
      .select(db.raw(`SUM(status IN ('sent', 'delivered')) AS sent`))
      .select(db.raw(`SUM(status IN ('failed', 'bounced')) AS failed`))

    return inertia.render('broadcasts/index', {
      project: ProjectTransformer.transform(project),
      broadcasts: broadcasts.map((broadcast) => {
        const count = counts.find((row) => row.broadcast_id === broadcast.id)
        return {
          id: broadcast.id,
          name: broadcast.name,
          status: broadcast.status,
          scheduledAt: broadcast.scheduledAt?.toISO() ?? null,
          recipientsCount: broadcast.recipientsCount,
          sent: Number(count?.sent ?? 0),
          failed: Number(count?.failed ?? 0),
          emailName: emails.find((e) => e.id === broadcast.emailId)?.name ?? null,
          segmentName: segments.find((s) => s.id === broadcast.segmentId)?.name ?? null,
        }
      }),
      emails: emails.map(({ id, name }) => ({ id, name })),
      segments: segments.map(({ id, name, contactCountCache }) => ({
        id,
        name,
        contactCount: contactCountCache,
      })),
    })
  }

  async store({ project, request, bouncer, response, session }: HttpContext) {
    await bouncer.with(EmailPolicy).authorize('create', project)

    const payload = await request.validateUsing(createBroadcastValidator)
    await this.broadcastService.createDraft(project, payload)

    session.flash('success', 'Broadcast draft created.')
    return response.redirect().back()
  }

  async send({ project, params, request, auth, bouncer, response, session }: HttpContext) {
    await bouncer.with(EmailPolicy).authorize('update', project)

    const { scheduledAt } = await request.validateUsing(sendBroadcastValidator)
    const broadcast = await this.#find(project.id, params.broadcastId)
    const date = scheduledAt ? DateTime.fromISO(scheduledAt) : undefined

    try {
      if (date && !date.isValid) throw new BusinessRuleViolation('Invalid date.')
      await this.broadcastService.launch(broadcast, auth.user!, date)
      session.flash('success', date ? 'Broadcast scheduled.' : 'Broadcast is being sent.')
    } catch (error) {
      if (!(error instanceof BusinessRuleViolation)) throw error
      session.flash('error', error.message)
    }

    return response.redirect().back()
  }

  async cancel({ project, params, bouncer, response, session }: HttpContext) {
    await bouncer.with(EmailPolicy).authorize('update', project)

    const broadcast = await this.#find(project.id, params.broadcastId)
    try {
      await this.broadcastService.cancel(broadcast)
      session.flash('success', 'Broadcast cancelled.')
    } catch (error) {
      if (!(error instanceof BusinessRuleViolation)) throw error
      session.flash('error', error.message)
    }

    return response.redirect().back()
  }

  async destroy({ project, params, bouncer, response, session }: HttpContext) {
    await bouncer.with(EmailPolicy).authorize('destroy', project)

    const broadcast = await this.#find(project.id, params.broadcastId)
    if (broadcast.status === 'draft') {
      await broadcast.delete()
      session.flash('success', 'Broadcast deleted.')
    } else {
      session.flash('error', 'Only drafts can be deleted.')
    }

    return response.redirect().back()
  }

  #find(projectId: number, broadcastId: string) {
    return Broadcast.query().where('projectId', projectId).where('id', broadcastId).firstOrFail()
  }
}
