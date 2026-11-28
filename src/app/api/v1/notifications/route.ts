import { NextRequest } from 'next/server'
import { z } from 'zod'
import { withTenant, ok, parseBody, parseQuery } from '@/server/api'
import { prisma } from '@/server/db'

const listQuery = z.object({ unread: z.enum(['true', 'false']).optional() })

/** Notifikasi in-app milik user yang login. */
export const GET = withTenant(async (req, ctx) => {
  const q = parseQuery(req, listQuery)
  const where = {
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    ...(q.unread === 'true' ? { readAt: null } : {}),
  }
  const [items, unreadCount] = await Promise.all([
    prisma.notification.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 30,
    }),
    prisma.notification.count({ where: { tenantId: ctx.tenantId, userId: ctx.userId, readAt: null } }),
  ])
  return ok({ items, unreadCount })
})

const markSchema = z.object({ id: z.string().optional(), all: z.boolean().default(false) })

/** Tandai satu atau semua notifikasi terbaca. */
export const PUT = withTenant(async (req, ctx) => {
  const body = await parseBody(req, markSchema)
  if (body.all) {
    await prisma.notification.updateMany({
      where: { tenantId: ctx.tenantId, userId: ctx.userId, readAt: null },
      data: { readAt: new Date() },
    })
    return ok({ markedAll: true })
  }
  if (body.id) {
    const n = await prisma.notification.findFirst({ where: { id: body.id, tenantId: ctx.tenantId, userId: ctx.userId } })
    if (n && !n.readAt) await prisma.notification.update({ where: { id: n.id }, data: { readAt: new Date() } })
    return ok({ marked: body.id })
  }
  return ok({ marked: null })
})
