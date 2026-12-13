import vine from '@vinejs/vine'

export const createBroadcastValidator = vine.create({
  emailId: vine.number(),
  segmentId: vine.number(),
  name: vine.string().trim().maxLength(120).optional(),
})

export const sendBroadcastValidator = vine.create({
  /** ISO 8601; absent = send now */
  scheduledAt: vine.string().trim().optional(),
})
