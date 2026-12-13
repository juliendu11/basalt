import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'broadcasts'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.increments('id').notNullable()
      table
        .integer('project_id')
        .unsigned()
        .notNullable()
        .references('id')
        .inTable('projects')
        .onDelete('CASCADE')
      table
        .integer('email_id')
        .unsigned()
        .nullable()
        .references('id')
        .inTable('emails')
        .onDelete('SET NULL')
      table
        .integer('segment_id')
        .unsigned()
        .nullable()
        .references('id')
        .inTable('segments')
        .onDelete('SET NULL')
      table.string('name', 120).notNullable()
      table.enum('status', ['draft', 'scheduled', 'sending', 'sent', 'cancelled']).notNullable()
      table.timestamp('scheduled_at').nullable()
      table.timestamp('completed_at').nullable()
      table.integer('recipients_count').unsigned().notNullable().defaultTo(0)

      // Content frozen at launch, same rule as a published campaign version
      table.string('subject', 255).nullable()
      table.text('html_content', 'mediumtext').nullable()
      table.text('text_content', 'mediumtext').nullable()
      table.string('sender_name', 255).nullable()
      table.string('sender_email', 254).nullable()
      table.string('reply_to', 254).nullable()

      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').nullable()

      table.index(['status', 'scheduled_at'], 'broadcasts_status_idx')
    })

    this.schema.alterTable('email_deliveries', (table) => {
      table
        .integer('broadcast_id')
        .unsigned()
        .nullable()
        .references('id')
        .inTable('broadcasts')
        .onDelete('SET NULL')
      table.index(['broadcast_id', 'status'], 'email_deliveries_broadcast_idx')
    })
  }

  async down() {
    this.schema.alterTable('email_deliveries', (table) => {
      table.dropForeign('broadcast_id')
      table.dropIndex(['broadcast_id', 'status'], 'email_deliveries_broadcast_idx')
      table.dropColumn('broadcast_id')
    })
    this.schema.dropTable(this.tableName)
  }
}
