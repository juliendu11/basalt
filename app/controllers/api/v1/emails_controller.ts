import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import EmailLayout from '#models/email_layout'
import EmailService from '#services/emails/email_service'
import { createEmailValidator, createEmailFromLayoutValidator } from '#validators/email'
import EmailTransformer from '#transformers/email_transformer'

/** Creates draft emails for external services (same validators as the UI). */
@inject()
export default class ApiEmailsController {
  constructor(protected emailService: EmailService) {}

  async store({ project, request, apiKey, serialize, response }: HttpContext) {
    let email
    if (request.input('layoutId')) {
      const payload = await request.validateUsing(createEmailFromLayoutValidator)
      const layout = await EmailLayout.query()
        .withScopes((scopes) => scopes.forProject(project))
        .where('id', payload.layoutId)
        .firstOrFail()
      email = await this.emailService.createFromLayout(project, layout, apiKey.creator, payload)
    } else {
      const payload = await request.validateUsing(createEmailValidator)
      email = await this.emailService.create(project, apiKey.creator, payload)
    }

    response.status(201)
    return serialize(EmailTransformer.transform(email))
  }
}
