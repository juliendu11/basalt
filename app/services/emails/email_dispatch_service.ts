import { inject } from '@adonisjs/core'
import nodemailer from 'nodemailer'
import env from '#start/env'
import type Contact from '#models/contact'
import type Project from '#models/project'
import type SmtpConnector from '#models/smtp_connector'
import SmtpConnectorService from '#services/smtp/smtp_connector_service'
import DeliveryTokenService from '#services/tracking/delivery_token_service'
import TrackingContentRewriter from '#services/tracking/tracking_content_rewriter'
import UnsubscribeService from '#services/unsubscribe/unsubscribe_service'
import {
  renderVariables,
  renderTextVariables,
  type VariableContext,
} from '#services/emails/variable_renderer'

const SEND_TIMEOUT_MS = 15_000

/** Content already frozen by the caller (campaign node config or broadcast row). */
export interface FrozenEmailContent {
  subject: string
  htmlContent: string
  textContent: string | null
  senderName: string
  senderEmail: string
  replyTo: string | null
}

/**
 * The one real SMTP send to a contact, shared by campaigns and broadcasts:
 * variables, tracking rewrite, unsubscribe headers. Idempotency and delivery
 * status belong to the caller.
 */
@inject()
export default class EmailDispatchService {
  constructor(
    protected smtpConnectorService: SmtpConnectorService,
    protected deliveryTokenService: DeliveryTokenService,
    protected trackingContentRewriter: TrackingContentRewriter,
    protected unsubscribeService: UnsubscribeService
  ) {}

  async send(
    connector: SmtpConnector,
    content: FrozenEmailContent,
    contact: Contact,
    project: Project,
    deliveryId: number
  ): Promise<{ messageId?: string }> {
    const decrypted = this.smtpConnectorService.decryptedConfig(connector)

    const transport = nodemailer.createTransport({
      host: decrypted.host,
      port: decrypted.port,
      secure: decrypted.encryption === 'ssl',
      requireTLS: decrypted.encryption === 'tls',
      auth: { user: decrypted.username, pass: decrypted.password },
      connectionTimeout: SEND_TIMEOUT_MS,
      greetingTimeout: SEND_TIMEOUT_MS,
      socketTimeout: SEND_TIMEOUT_MS,
    })

    const unsubscribeUrl = await this.unsubscribeService.urlFor(project, contact)

    const variableContext: VariableContext = {
      contact: {
        firstname: contact.firstName ?? '',
        lastname: contact.lastName ?? '',
        email: contact.email,
        phone: contact.phone ?? '',
        company: contact.company ?? '',
        country: contact.country ?? '',
        city: contact.city ?? '',
        language: contact.language ?? '',
        timezone: contact.timezone ?? '',
      },
      project: { name: project.name },
      subject: content.subject,
      unsubscribeUrl,
    }

    // Subject and text are plain text: HTML-escaping them would corrupt a
    // contact field containing `&`, `<`, etc.
    const subject = renderTextVariables(content.subject, variableContext)
    const html = renderVariables(content.htmlContent, variableContext)
    const text = content.textContent
      ? renderTextVariables(content.textContent, variableContext)
      : undefined

    // Rewritten AFTER variables so `{{ unsubscribe_url }}` is a real URL.
    const trackedHtml = this.trackingContentRewriter.rewrite(
      html,
      this.deliveryTokenService.encode(deliveryId),
      env.get('APP_URL')
    )

    return transport.sendMail({
      from: content.senderName
        ? `"${content.senderName}" <${content.senderEmail}>`
        : content.senderEmail,
      to: contact.email,
      replyTo: content.replyTo ?? undefined,
      subject,
      html: trackedHtml,
      text,
      // RFC 8058 one-click unsubscribe, required by Gmail/Yahoo for bulk senders
      headers: {
        'List-Unsubscribe': `<${unsubscribeUrl}/one-click>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
    })
  }
}
