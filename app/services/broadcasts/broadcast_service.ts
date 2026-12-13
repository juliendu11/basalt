import { inject } from '@adonisjs/core'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import type { Job } from 'bullmq'
import { DateTime } from 'luxon'
import Broadcast from '#models/broadcast'
import Contact from '#models/contact'
import Email from '#models/email'
import Project from '#models/project'
import Segment from '#models/segment'
import SmtpConnectorService from '#services/smtp/smtp_connector_service'
import type User from '#models/user'
import BroadcastLaunched from '#events/broadcast_launched'
import BusinessRuleViolation from '#exceptions/business_rule_violation'
import NonRetryableError from '#exceptions/non_retryable_error'
import QueueDispatcher from '#services/jobs/queue_dispatcher'
import EmailDispatchService from '#services/emails/email_dispatch_service'
import { composeEmailHtml, composeEmailText } from '#services/emails/email_layout_composer'
import { classifySmtpError } from '#services/automation/node_executors/send_email_executor'

/** A row left untouched this long lost its job (crash, Redis loss). */
const STALE_PROCESSING_MINUTES = 10
const STALE_QUEUED_MINUTES = 30
const UNSUBSCRIBE_TOKEN = /\{\{\s*unsubscribe_url\s*\}\}/

const sqlDate = (date: DateTime) => date.toSQL({ includeOffset: false })!

/**
 * One-off send of an `Email` to a `Segment`.
 *
 * draft -> scheduled -> sending -> sent (or cancelled). Recipients are frozen
 * as `queued` rows in `email_deliveries` when sending starts, so progress,
 * retries and double-send protection all live in the database.
 */
@inject()
export default class BroadcastService {
  constructor(
    protected queueDispatcher: QueueDispatcher,
    protected emailDispatchService: EmailDispatchService,
    protected smtpConnectorService: SmtpConnectorService
  ) {}

  /** `email` and `segment` are looked up inside the project: foreign ids 404. */
  async createDraft(
    project: Project,
    payload: { emailId: number; segmentId: number; name?: string }
  ): Promise<Broadcast> {
    const email = await Email.query()
      .withScopes((scopes) => scopes.forProject(project))
      .where('id', payload.emailId)
      .firstOrFail()
    const segment = await Segment.query()
      .withScopes((scopes) => scopes.forProject(project))
      .where('id', payload.segmentId)
      .firstOrFail()

    return Broadcast.create({
      projectId: project.id,
      emailId: email.id,
      segmentId: segment.id,
      name: payload.name || email.name,
      status: 'draft',
      recipientsCount: 0,
    })
  }

  /** Freezes the content, then sends now or at `scheduledAt`. */
  async launch(broadcast: Broadcast, actor: User, scheduledAt?: DateTime): Promise<void> {
    if (broadcast.status !== 'draft') {
      throw new BusinessRuleViolation('This broadcast was already launched.')
    }
    if (!broadcast.emailId || !broadcast.segmentId) {
      throw new BusinessRuleViolation('The email or segment of this broadcast no longer exists.')
    }

    const email = await Email.query()
      .where('id', broadcast.emailId)
      .preload('emailLayout')
      .firstOrFail()
    const htmlContent = composeEmailHtml(email, email.emailLayout ?? null)

    if (!UNSUBSCRIBE_TOKEN.test(htmlContent)) {
      throw new BusinessRuleViolation('Add {{ unsubscribe_url }} to the email before sending it.')
    }
    if (
      !(await this.smtpConnectorService.resolveForSend(broadcast.projectId, email.smtpConnectorId))
    ) {
      throw new BusinessRuleViolation('No enabled SMTP connector available for this email.')
    }

    const now = DateTime.now()
    const sendAt = scheduledAt && scheduledAt > now ? scheduledAt : now

    // Conditional update: a double click can only launch once
    const updated = await Broadcast.query()
      .where('id', broadcast.id)
      .where('status', 'draft')
      .update({
        status: 'scheduled',
        scheduled_at: sqlDate(sendAt),
        subject: email.subject,
        html_content: htmlContent,
        text_content: composeEmailText(email, email.emailLayout ?? null),
        sender_name: email.senderName,
        sender_email: email.senderEmail,
        reply_to: email.replyTo,
        smtp_connector_id: email.smtpConnectorId,
        updated_at: sqlDate(now),
      })
    if (!Number(updated)) throw new BusinessRuleViolation('This broadcast was already launched.')

    await BroadcastLaunched.dispatch(broadcast, actor)

    if (sendAt === now) await this.#dispatchStart(broadcast.id)
  }

  /** Stops a scheduled or running broadcast; already sent emails stay sent. */
  async cancel(broadcast: Broadcast): Promise<void> {
    const updated = await Broadcast.query()
      .where('id', broadcast.id)
      .whereIn('status', ['scheduled', 'sending'])
      .update({ status: 'cancelled', updated_at: sqlDate(DateTime.now()) })
    if (!Number(updated)) throw new BusinessRuleViolation('Nothing left to cancel.')

    await db
      .from('email_deliveries')
      .where('broadcast_id', broadcast.id)
      .where('status', 'queued')
      .delete()
  }

  /** Snapshots the recipients and enqueues one send job per row. */
  async start(broadcastId: number): Promise<void> {
    const now = sqlDate(DateTime.now())

    const started = await db.transaction(async (trx) => {
      const claimed = await trx
        .from('broadcasts')
        .where('id', broadcastId)
        .where('status', 'scheduled')
        .where('scheduled_at', '<=', now)
        .update({ status: 'sending', updated_at: now })
      if (!Number(claimed)) return false

      await trx.rawQuery(
        `INSERT INTO email_deliveries
           (project_id, broadcast_id, email_id, contact_id, idempotency_key, status, attempt_count, created_at, updated_at)
         SELECT b.project_id, b.id, b.email_id, c.id, CONCAT('broadcast:', b.id, ':', c.id), 'queued', 0, ?, ?
         FROM broadcasts b
         JOIN segment_contacts sc ON sc.segment_id = b.segment_id AND sc.excluded_at IS NULL
         JOIN contacts c ON c.id = sc.contact_id AND c.project_id = b.project_id
         WHERE b.id = ? AND c.status = 'subscribed' AND c.deleted_at IS NULL`,
        [now, now, broadcastId]
      )
      const [{ total }] = await trx
        .from('email_deliveries')
        .where('broadcast_id', broadcastId)
        .count('* as total')
      await trx
        .from('broadcasts')
        .where('id', broadcastId)
        .update({ recipients_count: Number(total) })
      return true
    })

    if (!started) return

    const rows = await db.from('email_deliveries').where('broadcast_id', broadcastId).select('id')
    for (const row of rows) await this.#dispatchSend(row.id)
    await this.#completeIfDone(broadcastId)
  }

  /** `lastAttempt` turns a retryable failure into a final one. */
  async sendOne(deliveryId: number, lastAttempt = false): Promise<void> {
    const now = DateTime.now()

    // Atomic claim: only one job can move a row to `processing`
    const claimed = await db
      .from('email_deliveries')
      .where('id', deliveryId)
      .where((query) =>
        query
          .where('status', 'queued')
          .orWhere((stale) =>
            stale
              .where('status', 'processing')
              .where('updated_at', '<', sqlDate(now.minus({ minutes: STALE_PROCESSING_MINUTES })))
          )
      )
      .update({ status: 'processing', updated_at: sqlDate(now) })
    if (!Number(claimed)) return

    const delivery = await db.from('email_deliveries').where('id', deliveryId).firstOrFail()
    const broadcast = await Broadcast.findOrFail(delivery.broadcast_id)
    const contact = await Contact.find(delivery.contact_id)

    // Cancelled, or the contact unsubscribed since the snapshot: not a failure
    if (broadcast.status !== 'sending' || contact?.status !== 'subscribed' || contact.deletedAt) {
      await db.from('email_deliveries').where('id', deliveryId).delete()
      await this.#completeIfDone(broadcast.id)
      return
    }

    const finish = async (updates: Record<string, unknown>) => {
      await db
        .from('email_deliveries')
        .where('id', deliveryId)
        .update({ ...updates, updated_at: sqlDate(DateTime.now()) })
    }

    let messageId: string | undefined
    try {
      const connector = await this.smtpConnectorService.resolveForSend(
        broadcast.projectId,
        broadcast.smtpConnectorId
      )
      if (!connector) throw new NonRetryableError('No SMTP connector available to send this email.')

      const project = await Project.findOrFail(broadcast.projectId)
      const info = await this.emailDispatchService.send(
        connector,
        {
          subject: broadcast.subject!,
          htmlContent: broadcast.htmlContent!,
          textContent: broadcast.textContent,
          senderName: broadcast.senderName!,
          senderEmail: broadcast.senderEmail!,
          replyTo: broadcast.replyTo,
        },
        contact,
        project,
        deliveryId
      )
      messageId = info.messageId
    } catch (error) {
      const classified = error instanceof NonRetryableError ? error : classifySmtpError(error)
      const final = lastAttempt || classified instanceof NonRetryableError

      await finish({
        status: final ? 'failed' : 'queued',
        last_error: classified.message,
        attempt_count: delivery.attempt_count + 1,
      })
      if (final) await this.#completeIfDone(broadcast.id)
      throw classified
    }

    await finish({
      status: 'sent',
      sent_at: sqlDate(DateTime.now()),
      provider_message_id: messageId ?? null,
      attempt_count: delivery.attempt_count + 1,
    })
    await this.#completeIfDone(broadcast.id)
  }

  /** Every minute: starts due broadcasts and re-enqueues orphaned rows. */
  async sweep(): Promise<void> {
    const now = DateTime.now()

    const due = await db
      .from('broadcasts')
      .where('status', 'scheduled')
      .where('scheduled_at', '<=', sqlDate(now))
      .select('id')
    for (const row of due) await this.#dispatchStart(row.id)

    const orphans = await db
      .from('email_deliveries')
      .join('broadcasts', 'broadcasts.id', 'email_deliveries.broadcast_id')
      .where('broadcasts.status', 'sending')
      .whereIn('email_deliveries.status', ['queued', 'processing'])
      .where(
        'email_deliveries.updated_at',
        '<',
        sqlDate(now.minus({ minutes: STALE_QUEUED_MINUTES }))
      )
      .select('email_deliveries.id')
      .limit(1000)
    for (const row of orphans) await this.#dispatchSend(row.id)
  }

  async #completeIfDone(broadcastId: number): Promise<void> {
    const pending = await db
      .from('email_deliveries')
      .where('broadcast_id', broadcastId)
      .whereIn('status', ['queued', 'processing'])
      .first()
    if (pending) return

    const now = sqlDate(DateTime.now())
    await db
      .from('broadcasts')
      .where('id', broadcastId)
      .where('status', 'sending')
      .update({ status: 'sent', completed_at: now, updated_at: now })
  }

  #dispatchStart(broadcastId: number) {
    return this.queueDispatcher.dispatch('emails', 'broadcast.start', { broadcastId })
  }

  #dispatchSend(deliveryId: number) {
    return this.queueDispatcher.dispatch('emails', 'broadcast.send', { deliveryId })
  }
}

export async function startBroadcastJob(payload: { broadcastId: number }) {
  const service = await app.container.make(BroadcastService)
  await service.start(payload.broadcastId)
}

export async function sendBroadcastEmailJob(payload: { deliveryId: number }, job: Job) {
  const service = await app.container.make(BroadcastService)
  await service.sendOne(payload.deliveryId, job.attemptsMade + 1 >= (job.opts.attempts ?? 1))
}
