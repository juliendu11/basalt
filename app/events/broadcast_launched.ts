import { BaseEvent } from '@adonisjs/core/events'
import type Broadcast from '#models/broadcast'
import type User from '#models/user'

export default class BroadcastLaunched extends BaseEvent {
  constructor(
    public broadcast: Broadcast,
    public actor: User
  ) {
    super()
  }
}
