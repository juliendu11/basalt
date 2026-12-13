import type Broadcast from '#models/broadcast'
import { BaseTransformer } from '@adonisjs/core/transformers'

export default class BroadcastTransformer extends BaseTransformer<Broadcast> {
  toObject() {
    return this.pick(this.resource, [
      'id',
      'projectId',
      'emailId',
      'segmentId',
      'name',
      'status',
      'scheduledAt',
      'completedAt',
      'recipientsCount',
      'createdAt',
    ])
  }
}
