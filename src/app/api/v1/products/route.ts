import { z } from 'zod'
import { withTenant, ok, fail, parseBody, parseQuery, audit } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'

const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  search: z.string().optional(),
  categoryId: z.string().optional(),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
  type: z.enum(['GOODS', 'SERVICE']).optional(),
})

export const GET = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'products.view')
  const q = parseQuery(req, listQuery)
  const where = {
    tenantId: ctx.tenantId,
    ...(q.search ? { OR: [{ code: { contains: q.search } }, { name: { contains: q.search } }, { barcode: { contains: q.search } }] } : {}),
    ...(q.categoryId ? { categoryId: q.categoryId } : {}),
    ...(q.status ? { status: q.status } : {}),
    ...(q.type ? { type: q.type } : {}),
  }
  const [total, items] = await Promise.all([
    prisma.product.count({ where }),
    prisma.product.findMany({
      where,
      orderBy: { code: 'asc' },
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
      include: { category: true, baseUnit: true },
    }),
  ])
  return ok({ items, pagination: { page: q.page, pageSize: q.pageSize, total } })
})

const createSchema = z.object({
  code: z.string().min(2).max(40),
  name: z.string().min(2).max(200),
  categoryId: z.string().optional().nullable(),
  baseUnitId: z.string(),
  barcode: z.string().optional().nullable(),
  description: z.string().optional().nullable(),
  type: z.enum(['GOODS', 'SERVICE']).default('GOODS'),
  status: z.enum(['ACTIVE', 'INACTIVE']).default('ACTIVE'),
  minStock: z.number().nonnegative().default(0),
  maxStock: z.number().nonnegative().default(0),
  reorderPoint: z.number().nonnegative().default(0),
  defaultPrice: z.number().nonnegative(),
})

export const POST = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'products.create')
  const body = await parseBody(req, createSchema)
  const exists = await prisma.product.findUnique({ where: { tenantId_code: { tenantId: ctx.tenantId, code: body.code } } })
  if (exists) return fail('CONFLICT', 'Product code already exists', 409)
  const unit = await prisma.unit.findFirst({ where: { id: body.baseUnitId, tenantId: ctx.tenantId } })
  if (!unit) return fail('NOT_FOUND', 'Unit not found', 404)
  if (body.categoryId) {
    const category = await prisma.productCategory.findFirst({ where: { id: body.categoryId, tenantId: ctx.tenantId } })
    if (!category) return fail('NOT_FOUND', 'Category not found', 404)
  }
  const product = await prisma.product.create({
    data: { ...body, tenantId: ctx.tenantId },
    include: { category: true, baseUnit: true },
  })
  await audit(ctx, 'CREATE', 'Product', product.id, { code: product.code })
  return ok(product, 201)
})
