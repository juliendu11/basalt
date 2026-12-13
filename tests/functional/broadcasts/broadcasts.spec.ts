import app from '@adonisjs/core/services/app'
import { test } from '@japa/runner'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import { UserFactory } from '#database/factories/user_factory'
import OrganizationService from '#services/organizations/organization_service'
import ProjectService from '#services/projects/project_service'
import ContactService from '#services/contacts/contact_service'
import SegmentService from '#services/segments/segment_service'
import EmailService from '#services/emails/email_service'
import SmtpConnectorService from '#services/smtp/smtp_connector_service'
import ApiKeyService from '#services/api_keys/api_key_service'
import UnsubscribeService from '#services/unsubscribe/unsubscribe_service'
import BroadcastService from '#services/broadcasts/broadcast_service'
import Broadcast from '#models/broadcast'
import SegmentContact from '#models/segment_contact'

const organizationService = await app.container.make(OrganizationService)
const projectService = await app.container.make(ProjectService)
const contactService = await app.container.make(ContactService)
const segmentService = await app.container.make(SegmentService)
const emailService = await app.container.make(EmailService)
const smtpConnectorService = await app.container.make(SmtpConnectorService)
const apiKeyService = await app.container.make(ApiKeyService)
const unsubscribeService = await app.container.make(UnsubscribeService)
const broadcastService = await app.container.make(BroadcastService)

async function fixtures(htmlContent = '<p>Hi</p><a href="{{ unsubscribe_url }}">stop</a>') {
  const owner = await UserFactory.create()
  const organization = await organizationService.create(owner, { name: 'Acme' })
  const project = await projectService.create(organization, owner, {
    name: 'Marketing',
    timezone: 'Europe/Paris',
  })
  // Mailcatcher (docker-compose.dev.yml)
  await smtpConnectorService.create(project, owner, {
    name: 'Local',
    host: 'localhost',
    port: 1025,
    username: 'u',
    password: 'p',
    encryption: 'none',
    fromEmail: 'news@example.com',
    fromName: 'Acme',
  })
  const segment = await segmentService.save(project, {
    name: 'Newsletter',
    definition: { combinator: 'AND', conditions: [] },
  })
  const contacts = []
  for (const address of ['a@example.com', 'b@example.com', 'c@example.com']) {
    const contact = await contactService.create(project, owner, { email: address })
    await SegmentContact.updateOrCreate(
      { segmentId: segment.id, contactId: contact.id },
      { addedAt: DateTime.now() }
    )
    contacts.push(contact)
  }
  const email = await emailService.create(project, owner, {
    name: 'News',
    subject: 'Hello',
    senderName: 'Acme',
    senderEmail: 'news@example.com',
    htmlContent,
  })
  const broadcast = await broadcastService.createDraft(project, {
    emailId: email.id,
    segmentId: segment.id,
  })
  return { owner, project, segment, contacts, email, broadcast }
}

async function deliveries(broadcastId: number) {
  return db.from('email_deliveries').where('broadcast_id', broadcastId).orderBy('contact_id')
}

test.group('Broadcasts', () => {
  test('sends once to each subscribed member, then is marked sent', async ({ assert }) => {
    const { owner, contacts, broadcast } = await fixtures()
    await unsubscribeService.unsubscribe(contacts[2], 'manual')

    await broadcastService.launch(broadcast, owner)
    await broadcastService.start(broadcast.id)
    await broadcastService.start(broadcast.id)

    const rows = await deliveries(broadcast.id)
    assert.deepEqual(
      rows.map((row) => row.contact_id),
      [contacts[0].id, contacts[1].id]
    )

    for (const row of rows) {
      await broadcastService.sendOne(row.id)
      await broadcastService.sendOne(row.id)
    }

    const sent = await deliveries(broadcast.id)
    assert.deepEqual(
      sent.map((row) => [row.status, row.attempt_count]),
      [
        ['sent', 1],
        ['sent', 1],
      ]
    )
    await broadcast.refresh()
    assert.equal(broadcast.status, 'sent')
    assert.equal(broadcast.recipientsCount, 2)
  })

  test("sends through the email's connector instead of the default", async ({ assert }) => {
    const { owner, project, email, broadcast } = await fixtures()
    // Nothing listens on port 1: a failed send proves this connector was used
    const other = await smtpConnectorService.create(project, owner, {
      name: 'Other',
      host: '127.0.0.1',
      port: 1,
      username: 'u',
      password: 'p',
      encryption: 'none',
      fromEmail: 'other@example.com',
      fromName: 'Other',
    })
    await email.merge({ smtpConnectorId: other.id }).save()

    await broadcastService.launch(broadcast, owner)
    await broadcastService.start(broadcast.id)

    await broadcast.refresh()
    assert.equal(broadcast.smtpConnectorId, other.id)
    const [row] = await deliveries(broadcast.id)
    await assert.rejects(() => broadcastService.sendOne(row.id), /ECONNREFUSED/)
  })

  test('refuses a connector from another project on an email', async ({ assert }) => {
    const { owner, email } = await fixtures()
    const foreign = await fixtures()
    const connector = await smtpConnectorService.resolveForSend(foreign.project.id)

    await assert.rejects(
      () =>
        emailService.update(email, owner, {
          name: email.name,
          subject: email.subject,
          senderName: email.senderName,
          senderEmail: email.senderEmail,
          htmlContent: email.htmlContent!,
          smtpConnectorId: connector!.id,
        }),
      'This SMTP connector does not exist.'
    )
  })

  test('refuses to launch without an unsubscribe link', async ({ assert }) => {
    const { owner, broadcast } = await fixtures('<p>Hi</p>')

    await assert.rejects(() => broadcastService.launch(broadcast, owner), /unsubscribe_url/)
  })

  test('a scheduled broadcast does not start early and can be cancelled', async ({ assert }) => {
    const { owner, broadcast } = await fixtures()

    await broadcastService.launch(broadcast, owner, DateTime.now().plus({ days: 1 }))
    await broadcastService.start(broadcast.id)
    assert.lengthOf(await deliveries(broadcast.id), 0)

    await broadcastService.cancel(broadcast)
    await broadcast.refresh()
    assert.equal(broadcast.status, 'cancelled')
  })

  test('a retryable failure is queued again, the last attempt fails it', async ({ assert }) => {
    const { owner, project, broadcast } = await fixtures()
    await broadcastService.launch(broadcast, owner)
    await broadcastService.start(broadcast.id)
    await db.from('smtp_connectors').where('project_id', project.id).update({ port: 1 })
    const [first] = await deliveries(broadcast.id)

    await assert.rejects(() => broadcastService.sendOne(first.id))
    const [queued] = await deliveries(broadcast.id)
    assert.equal(queued.status, 'queued')

    await assert.rejects(() => broadcastService.sendOne(first.id, true))
    const [failed] = await deliveries(broadcast.id)
    assert.equal(failed.status, 'failed')
  })

  test('a member creates a draft and sends it from the UI', async ({ client, assert }) => {
    const { owner, project, broadcast } = await fixtures()
    const base = `/organizations/${project.organizationId}/projects/${project.id}/broadcasts`

    const page = await client.get(base).loginAs(owner)
    page.assertStatus(200)

    const response = await client
      .post(`${base}/${broadcast.id}/send`)
      .loginAs(owner)
      .withCsrfToken()
      .redirects(0)

    response.assertStatus(302)
    await broadcast.refresh()
    assert.equal(broadcast.status, 'scheduled')
  })

  test('the API creates a draft email and a draft broadcast', async ({ client, assert }) => {
    const { owner, project, segment } = await fixtures()
    const { token } = await apiKeyService.generate(project, owner, { name: 'site' })

    const email = await client.post('/api/v1/emails').bearerToken(token).json({
      name: 'From API',
      subject: 'S',
      senderName: 'Acme',
      senderEmail: 'news@example.com',
      htmlContent: '<p>x</p>',
    })
    email.assertStatus(201)

    const response = await client
      .post('/api/v1/broadcasts')
      .bearerToken(token)
      .json({ emailId: email.body().data.id, segmentId: segment.id })
    response.assertStatus(201)

    const created = await Broadcast.findOrFail(response.body().data.id)
    assert.equal(created.status, 'draft')
  })

  test('one-click unsubscribe works by POST without CSRF token', async ({ client, assert }) => {
    const { project, contacts } = await fixtures()
    const url = new URL(await unsubscribeService.urlFor(project, contacts[0]))

    const response = await client.post(`${url.pathname}/one-click`)

    response.assertStatus(200)
    await contacts[0].refresh()
    assert.equal(contacts[0].status, 'unsubscribed')
  })
})
