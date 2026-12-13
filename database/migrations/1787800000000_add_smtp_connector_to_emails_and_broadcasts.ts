import { BaseSchema } from '@adonisjs/lucid/schema'

/** `NULL` means "use the project's default connector". */
export default class extends BaseSchema {
  async up() {
    for (const tableName of ['emails', 'broadcasts']) {
      this.schema.alterTable(tableName, (table) => {
        table
          .integer('smtp_connector_id')
          .unsigned()
          .nullable()
          .references('id')
          .inTable('smtp_connectors')
          .onDelete('SET NULL')
      })
    }
  }

  async down() {
    for (const tableName of ['emails', 'broadcasts']) {
      this.schema.alterTable(tableName, (table) => {
        table.dropForeign('smtp_connector_id')
        table.dropColumn('smtp_connector_id')
      })
    }
  }
}
