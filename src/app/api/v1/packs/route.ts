import { NextRequest } from 'next/server'
import { z } from 'zod'
import { withTenant, ok, parseBody, audit } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'
import { BusinessError } from '@/server/errors'

/**
 * Industry Pack framework (§6): pack memakai core modul yang sama,
 * aktifasi hanya mengatur entitlement tenant.
 */
const PACKS = [
  { key: 'TRADING', name: 'Trading & Distribution', description: 'Multi-warehouse, delivery, credit limit, komisi, margin analysis', status: 'AVAILABLE' },
  { key: 'RETAIL', name: 'Retail & Omnichannel', description: 'POS, kasir, promosi, loyalitas', status: 'ROADMAP' },
  { key: 'FNB', name: 'Food & Beverage', description: 'Resep, bahan baku, outlet, HPP per porsi', status: 'ROADMAP' },
  { key: 'MANUFACTURING', name: 'Manufacturing', description: 'BOM, work order, produksi, costing', status: 'ROADMAP' },
  { key: 'SERVICES', name: 'Professional Services', description: 'Proyek, timesheet, retainer, billing progres', status: 'ROADMAP' },
  { key: 'CONSTRUCTION', name: 'Construction', description: 'Proyek, progress claim, estimasi biaya, ARO', status: 'ROADMAP' },
] as const

type PackKey = (typeof PACKS)[number]['key']

/** Daftar pack + status entitlement tenant. */
export const GET = withTenant(async (_req, ctx) => {
  requirePermission(ctx, 'settings.view')
  const entitlements = await prisma.packEntitlement.findMany({ where: { tenantId: ctx.tenantId } })
  const enabledMap = new Map(entitlements.map((e) => [e.packKey, e.enabled]))
  return ok({
    items: PACKS.map((p) => ({ ...p, enabled: enabledMap.get(p.key) ?? false })),
  })
})

const toggleSchema = z.object({
  packKey: z.enum(['TRADING', 'RETAIL', 'FNB', 'MANUFACTURING', 'SERVICES', 'CONSTRUCTION'] satisfies readonly PackKey[]),
  enabled: z.boolean(),
})

/** Toggle entitlement pack — hanya TRADING yang tersedia untuk diaktifkan. */
export const POST = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'settings.manage')
  const body = await parseBody(req, toggleSchema)
  const pack = PACKS.find((p) => p.key === body.packKey)
  if (!pack) throw new BusinessError('VALIDATION_ERROR', 'Pack tidak dikenal')
  if (body.enabled && pack.status !== 'AVAILABLE') {
    throw new BusinessError('BUSINESS_RULE', `Pack ${pack.name} masih ROADMAP — belum bisa diaktifkan`)
  }

  const existing = await prisma.packEntitlement.findUnique({
    where: { tenantId_packKey: { tenantId: ctx.tenantId, packKey: body.packKey } },
  })
  const entitlement = existing
    ? await prisma.packEntitlement.update({ where: { id: existing.id }, data: { enabled: body.enabled } })
    : await prisma.packEntitlement.create({
        data: { tenantId: ctx.tenantId, packKey: body.packKey, enabled: body.enabled },
      })

  await audit(ctx, body.enabled ? 'ENABLE' : 'DISABLE', 'PackEntitlement', entitlement.id, { packKey: body.packKey })
  return ok(entitlement)
})
