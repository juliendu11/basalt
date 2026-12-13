import { BroadcastSchema } from '#database/schema'
import { belongsTo, column, scope } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import Email from '#models/email'
import Segment from '#models/segment'

export default class Broadcast extends BroadcastSchema {
  @column()
  declare status: 'draft' | 'scheduled' | 'sending' | 'sent' | 'cancelled'

  @belongsTo(() => Email)
  declare email: BelongsTo<typeof Email>

  @belongsTo(() => Segment)
  declare segment: BelongsTo<typeof Segment>

  /** Usage: Broadcast.query().withScopes((s) => s.forProject(project)) */
  static forProject = scope((query, project: { id: number }) => {
    query.where('projectId', project.id)
  })
}
