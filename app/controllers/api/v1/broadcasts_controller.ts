import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import BroadcastService from '#services/broadcasts/broadcast_service'
import { createBroadcastValidator } from '#validators/broadcast'
import BroadcastTransformer from '#transformers/broadcast_transformer'

/** Draft only, on purpose: sending always takes a human click in the UI. */
@inject()
export default class ApiBroadcastsController {
  constructor(protected broadcastService: BroadcastService) {}

  async store({ project, request, serialize, response }: HttpContext) {
    const payload = await request.validateUsing(createBroadcastValidator)
    const broadcast = await this.broadcastService.createDraft(project, payload)

    response.status(201)
    return serialize(BroadcastTransformer.transform(broadcast))
  }
}
