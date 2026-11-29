/* eslint-disable no-console */
/**
 * Demo seed — PT Nusantara Distribusi Indonesia (pasar Indonesia, nominal IDR realistis).
 * Transaksi dibuat lewat service yang sama dengan produksi (journal + stock ledger)
 * sehingga konsistensi by construction.
 *
 * Run: npx tsx prisma/seed.ts
 * Login demo (semua password: password123):
 *   owner@nusantara.co.id / finance@ / sales@ / purchasing@ / gudang@ / gm@ / direktur@ / auditor@ / ...
 */
import { PrismaClient, Prisma } from '@prisma/client'
import bcrypt from 'bcryptjs'
import { Prisma as P } from '@prisma/client'
import { SYSTEM_ROLES } from '../src/server/domain/rbac'
import type { TenantContext } from '../src/server/auth/session'
import { postDelivery, postInvoiceFromOrder, postCustomerPayment, confirmSalesOrder } from '../src/server/services/sales-service'
import { postGoodsReceipt, postSupplierInvoiceFromOrder, postSupplierPayment } from '../src/server/services/purchasing-service'
import { postJournal } from '../src/server/services/journal'
import { applyMovement } from '../src/server/services/stock-ledger'
import { nextDocNumber } from '../src/server/services/numbering'
import { submitForApproval } from '../src/server/services/approval-service'
import { ALL_PERMISSIONS, type PermissionKey } from '../src/server/domain/rbac'

const prisma = new PrismaClient()
const D = (v: string | number | P.Decimal) => new P.Decimal(v)

// deterministic pseudo-random
let seedState = 42
const rand = () => { seedState = (seedState * 1103515245 + 12345) % 2147483648; return seedState / 2147483648 }
const pick = <T,>(arr: T[]) => arr[Math.floor(rand() * arr.length)]
const randInt = (min: number, max: number) => Math.floor(rand() * (max - min + 1)) + min
const daysAgo = (n: number) => new Date(Date.now() - n * 86400_000)

async function main() {
  console.log('Cleaning database...')
  // approval tables reference documents — purge first
  // order matters: children first, cascades handle the rest
  for (const t of ['QuotationItem', 'Quotation', 'Lead', 'StockOpnameLine', 'StockOpname', 'OvertimeRequest', 'LeaveRequest', 'AttendanceRecord', 'Expense', 'Budget', 'PackEntitlement', 'PasswordResetToken', 'Department', 'BankReconLine', 'BankReconciliation', 'DepreciationRun', 'FixedAsset', 'Payslip', 'PayrollPeriod', 'Employee', 'KnowledgeChunk', 'KnowledgeDocument', 'Task', 'PlatformInvoice', 'ApprovalAction', 'ApprovalRequest', 'AIMessage', 'AIConversation', 'AIUsageRecord', 'PaymentAllocation', 'SupplierPaymentAllocation',
    'CustomerPayment', 'SupplierPayment', 'SalesInvoiceItem', 'SupplierInvoiceItem', 'SalesInvoice', 'SupplierInvoice',
    'DeliveryOrderItem', 'DeliveryOrder', 'SalesOrderItem', 'SalesOrder', 'GoodsReceiptItem', 'GoodsReceipt',
    'PurchaseOrderItem', 'PurchaseOrder', 'PurchaseRequestItem', 'PurchaseRequest',
    'ApprovalStep', 'ApprovalWorkflow', 'StockTransferLine', 'StockTransfer', 'StockAdjustmentLine', 'StockAdjustment',
    'StockReservation', 'StockMovement', 'StockBalance', 'JournalLine', 'JournalEntry', 'FiscalPeriod', 'AccountMapping',
    'PaymentAccount', 'Account', 'ProductPrice', 'Product', 'UnitConversion', 'Unit', 'ProductCategory', 'Customer',
    'Supplier', 'Warehouse', 'Branch', 'Company', 'Notification', 'IdempotencyKey', 'DocumentSequence', 'AuditLog',
    'UserRole', 'RolePermission', 'Role', 'TenantUser', 'UserSession', 'User', 'Subscription', 'SubscriptionPlan', 'Tenant']) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (prisma as any)[t[0].toLowerCase() + t.slice(1)].deleteMany()
  }

  console.log('Plans & tenant...')
  const plans = await Promise.all([
    prisma.subscriptionPlan.create({ data: { code: 'STARTER', name: 'Starter', maxUsers: 5, maxBranches: 1, aiQuotaMonthly: 0, priceMonthly: 499000, featuresJson: JSON.stringify(['inventory', 'sales', 'reports_basic']) } }),
    prisma.subscriptionPlan.create({ data: { code: 'BUSINESS', name: 'Business', maxUsers: 25, maxBranches: 5, aiQuotaMonthly: 500, priceMonthly: 1499000, featuresJson: JSON.stringify(['inventory', 'sales', 'purchasing', 'finance', 'ai_assistant', 'branches']) } }),
    prisma.subscriptionPlan.create({ data: { code: 'PROFESSIONAL', name: 'Professional', maxUsers: 100, maxBranches: 20, aiQuotaMonthly: 2000, priceMonthly: 3999000, featuresJson: JSON.stringify(['inventory', 'sales', 'purchasing', 'finance', 'hr', 'workflow', 'ai_bi', 'reports_advanced']) } }),
    prisma.subscriptionPlan.create({ data: { code: 'ENTERPRISE', name: 'Enterprise', maxUsers: 100000, maxBranches: 1000, aiQuotaMonthly: 10000, priceMonthly: 9999000, featuresJson: JSON.stringify(['*']) } }),
  ])
  const tenant = await prisma.tenant.create({
    data: {
      name: 'PT Nusantara Distribusi Indonesia', slug: 'nusantara', status: 'ACTIVE',
      valuationMethod: 'WAC', baseCurrency: 'IDR',
    },
  })
  await prisma.subscription.create({
    data: { tenantId: tenant.id, planId: plans[2].id, status: 'ACTIVE', billingCycle: 'MONTHLY', currentPeriodEnd: new Date(Date.now() + 30 * 86400_000) },
  })
  await prisma.company.create({
    data: {
      tenantId: tenant.id, legalName: 'PT Nusantara Distribusi Indonesia', brandName: 'Nusantara Distribution',
      taxId: '01.888.222.9-401.000', address: 'Jl. Raya Industri Kavling 12, Cikarang', city: 'Bekasi',
      province: 'Jawa Barat', phone: '(021) 8987-6543', email: 'info@nusantara.co.id', taxRatePercent: 11,
    },
  })

  console.log('Branches, warehouses...')
  const [bJak, bSmg, bSby] = await Promise.all([
    prisma.branch.create({ data: { tenantId: tenant.id, code: 'B01', name: 'Kantor Pusat Jakarta', address: 'Cikarang, Bekasi', isCentral: true } }),
    prisma.branch.create({ data: { tenantId: tenant.id, code: 'B02', name: 'Cabang Semarang', address: 'Jl. Kaligawe, Semarang' } }),
    prisma.branch.create({ data: { tenantId: tenant.id, code: 'B03', name: 'Cabang Surabaya', address: 'Jl. Margomulyo, Surabaya' } }),
  ])
  const [whJak, whSmg, whSby] = await Promise.all([
    prisma.warehouse.create({ data: { tenantId: tenant.id, branchId: bJak.id, code: 'WH-01', name: 'Gudang Pusat Jakarta' } }),
    prisma.warehouse.create({ data: { tenantId: tenant.id, branchId: bSmg.id, code: 'WH-02', name: 'Gudang Semarang' } }),
    prisma.warehouse.create({ data: { tenantId: tenant.id, branchId: bSby.id, code: 'WH-03', name: 'Gudang Surabaya' } }),
  ])

  console.log('Roles, users (10)...')
  const roles: Record<string, { id: string }> = {}
  for (const [code, def] of Object.entries(SYSTEM_ROLES)) {
    const role = await prisma.role.create({ data: { tenantId: tenant.id, code, name: def.name, isSystem: true } })
    const perms = def.permissions === '*' ? ALL_PERMISSIONS : def.permissions
    for (const p of perms) {
      await prisma.rolePermission.create({ data: { roleId: role.id, permissionKey: p } })
    }
    roles[code] = role
  }
  const passwordHash = await bcrypt.hash('password123', 10)
  const userDefs = [
    { email: 'owner@nusantara.co.id', name: 'Budi Santoso', role: 'OWNER' },
    { email: 'direktur@nusantara.co.id', name: 'Sri Wahyuni', role: 'DIRECTOR' },
    { email: 'gm@nusantara.co.id', name: 'Andi Wirawan', role: 'GENERAL_MANAGER' },
    { email: 'finance@nusantara.co.id', name: 'Dewi Lestari', role: 'FINANCE_MANAGER' },
    { email: 'finance2@nusantara.co.id', name: 'Rina Marlina', role: 'FINANCE_STAFF' },
    { email: 'sales@nusantara.co.id', name: 'Joko Prasetyo', role: 'SALES_MANAGER' },
    { email: 'sales2@nusantara.co.id', name: 'Fitri Handayani', role: 'SALES_STAFF' },
    { email: 'purchasing@nusantara.co.id', name: 'Agus Salim', role: 'PURCHASING_MANAGER' },
    { email: 'purchasing2@nusantara.co.id', name: 'Hendra Gunawan', role: 'PURCHASING_STAFF' },
    { email: 'gudang@nusantara.co.id', name: 'Bambang Wijaya', role: 'WAREHOUSE_MANAGER' },
    { email: 'auditor@nusantara.co.id', name: 'Kartika Sari', role: 'AUDITOR' },
  ]
  const users: Record<string, { userId: string; tenantUserId: string }> = {}
  for (const u of userDefs) {
    const user = await prisma.user.create({ data: { email: u.email, name: u.name, passwordHash } })
    const membership = await prisma.tenantUser.create({ data: { tenantId: tenant.id, userId: user.id } })
    await prisma.userRole.create({ data: { userId: membership.id, roleId: roles[u.role].id, tenantId: tenant.id } })
    users[u.email] = { userId: user.id, tenantUserId: membership.id }
  }

  const seedCtx = (email: string): TenantContext => ({
    tenantId: tenant.id, tenantName: tenant.name,
    userId: users[email].userId, tenantUserId: users[email].tenantUserId,
    name: userDefs.find((u) => u.email === email)!.name, email,
    roleCodes: ['OWNER'], roleNames: ['Company Owner'],
    permissions: new Set(ALL_PERMISSIONS as PermissionKey[]),
    branchIds: null,
  })

  console.log('Units, categories, products (50)...')
  const unitDefs = [
    { code: 'PCS', name: 'Pieces' }, { code: 'BOX', name: 'Box (isi 24)' }, { code: 'CTN', name: 'Carton (isi 144)' },
    { code: 'KG', name: 'Kilogram' }, { code: 'L', name: 'Liter' }, { code: 'PAK', name: 'Pak' },
  ]
  const units: Record<string, string> = {}
  for (const u of unitDefs) {
    const unit = await prisma.unit.create({ data: { tenantId: tenant.id, ...u } })
    units[u.code] = unit.id
  }
  await prisma.unitConversion.create({ data: { tenantId: tenant.id, fromUnitId: units.BOX, toUnitId: units.PCS, factor: 24 } })
  await prisma.unitConversion.create({ data: { tenantId: tenant.id, fromUnitId: units.CTN, toUnitId: units.BOX, factor: 6 } })
  await prisma.unitConversion.create({ data: { tenantId: tenant.id, fromUnitId: units.CTN, toUnitId: units.PCS, factor: 144 } })

  const catDefs = [
    { code: 'MI', name: 'Makanan Instan' }, { code: 'MN', name: 'Minuman' }, { code: 'KB', name: 'Kebutuhan Rumah Tangga' },
    { code: 'SPP', name: 'Sembako & Pantry' }, { code: 'PI', name: 'Perawatan Induk' },
  ]
  const cats: Record<string, string> = {}
  for (const c of catDefs) {
    const cat = await prisma.productCategory.create({ data: { tenantId: tenant.id, ...c } })
    cats[c.code] = cat.id
  }

  const productDefs: [string, string, string, number][] = [
    ['MI-GOR-85', 'Mie Instan Goreng Spesial 85g', 'MI', 2600], ['MI-KUA-69', 'Mie Instan Kuah Ayam Bawang 69g', 'MI', 2400],
    ['MI-GOR-2B', 'Mie Instan Goreng Double Blaseng 82g', 'MI', 3200], ['MI-SED-77', 'Mie Instan Sedaap Goreng 77g', 'MI', 2800],
    ['MI-BIH-60', 'Bihun Instan Ayam Bawang 60g', 'MI', 2500], ['MI-SPO-77', 'Mie Instan Spaghetti Goreng 77g', 'MI', 2900],
    ['MI-LAG-65', 'Mie Instan Lagisto Kuah Ayam 65g', 'MI', 2300], ['MI-BIO-90', 'Mie Telor Goreng Biomuh 90g', 'MI', 3100],
    ['MI-KRI-70', 'Mie Kering Kara Instan 70g', 'MI', 2700], ['MI-SAY-75', 'Mie Instan Sayur Aneka 75g', 'MI', 2450],
    ['MN-AQU-600', 'Air Mineral Botol 600ml', 'MN', 2700], ['MN-AQU-1500', 'Air Mineral Botol 1500ml', 'MN', 5200],
    ['MN-AQG-240', 'Air Mineral Galon 19L (isi ulang)', 'MN', 18500], ['MN-TEH-350', 'Teh Botol Sosro 350ml', 'MN', 4300],
    ['MN-KOP-165', 'Kopi Susu Kaleng 165ml', 'MN', 6800], ['MN-SUS-250', 'Susu UHT Cokelat 250ml', 'MN', 6200],
    ['MN-JUS-250', 'Jus Buah Kemasan 250ml', 'MN', 5400], ['MN-Energy-250', 'Minuman Energi 250ml', 'MN', 7900],
    ['MN-COC-375', 'Soft Drink Cola Botol 375ml', 'MN', 7200], ['MN-SAR-320', 'Sari Buah Jeruk 320ml', 'MN', 8100],
    ['KB-RIN-770', 'Deterjen Bubuk 770g', 'KB', 18500], ['KB-RIN-1800', 'Deterjen Bubuk 1.8kg', 'KB', 41000],
    ['KB-SUN-755', 'Sabun Cuci Piring 755ml', 'KB', 16800], ['KB-SKM-26', 'Sabun Mandi Batang 26g? no—85g', 'KB', 4200],
    ['KB-SHM-450', 'Shampoo Sachet strip 10x15ml? no—450ml', 'KB', 23500], ['KB-PEN-17', 'Pembersih Lantai 17ml sachet x12', 'KB', 15000],
    ['KB-GAR-500', 'Pembersih Kamar Mandi 500ml', 'KB', 19500], ['KB-KRE-400', 'Pengharum Ruangan 400ml', 'KB', 22500],
    ['KB-TIS-250', 'Tisu Wajah 250 sheet', 'KB', 14200], ['KB-SAR-60', 'Sarung Tangan Plastik roll 60', 'KB', 9800],
    ['SP-BER-1KG', 'Beras Premium 1kg', 'SPP', 14500], ['SP-BER-5KG', 'Beras Premium 5kg', 'SPP', 71000],
    ['SP-GUL-1KG', 'Gula Pasir 1kg', 'SPP', 17500], ['SP-TEP-1KG', 'Tepung Terigu 1kg', 'SPP', 12800],
    ['SP-MIG-400', 'Mie Telur Kering 400g', 'SPP', 13500], ['SP-MIN-1L', 'Minyak Goreng 1L', 'SPP', 18500],
    ['SP-MIN-2L', 'Minyak Goreng 2L', 'SPP', 36500], ['SP-KEC-520', 'Kecap Manis 520ml', 'SPP', 23200],
    ['SP-SAU-340', 'Saus Sambal 340ml', 'SPP', 15800], ['SP-SAE-135', 'Saus Tomat 135ml', 'SPP', 8900],
    ['PI-SIK-250', 'Sikat Gigi 250', 'PI', 11500], ['PI-PAS-120', 'Pasta Gigi 120g', 'PI', 16800],
    ['PI-SAB-250', 'Sabun Cuci Tidak? Sabun Cuci Tangan 250ml', 'PI', 18600], ['PI-DEO-150', 'Deodorant Roll On 150ml? 40ml', 'PI', 21400],
    ['PI-KOM-45', 'Kompres Dingin Instan 45g', 'PI', 9800], ['PI-PUR-60', 'Pure Kelapa? Pewangi Pakaian 60ml', 'PI', 12900],
    ['PI-LIS-20', 'Minyak Kayu Putih 20ml', 'PI', 8700], ['PI-TOL-30', 'Tolak Angin 3x15ml', 'PI', 14200],
    ['PI-BAL-60', 'Balsem Lebat? Balsem 60g', 'PI', 19500], ['PI-MER-15', 'Obat Merah? Lotion Antiseptik 15ml', 'PI', 7900],
  ]
  const products: { id: string; code: string; price: number }[] = []
  for (const [code, name, cat, buyPrice] of productDefs) {
    const sellPrice = Math.round(buyPrice * (1.15 + rand() * 0.2) / 100) * 100
    const p = await prisma.product.create({
      data: {
        tenantId: tenant.id, code, name, categoryId: cats[cat], baseUnitId: units.PCS,
        type: 'GOODS', barcode: `899${randInt(1000000, 9999999)}${randInt(10, 99)}`,
        minStock: Math.max(20, Math.round(200 / (buyPrice / 3000))), reorderPoint: Math.max(40, Math.round(350 / (buyPrice / 3000))),
        defaultPrice: sellPrice,
      },
    })
    products.push({ id: p.id, code, price: sellPrice })
  }
  const services = [
    { code: 'SVC-DELIV', name: 'Jasa Pengiriman Barang per Kiriman' },
    { code: 'SVC-INSTAL', name: 'Jasa Instalasi Rak Display' },
  ]
  for (const s of services) {
    await prisma.product.create({
      data: { tenantId: tenant.id, code: s.code, name: s.name, categoryId: cats.SPP, baseUnitId: units.PCS, type: 'SERVICE', defaultPrice: 150000 },
    })
  }

  console.log('Customers (20), suppliers (10)...')
  const customerDefs = [
    ['C-001', 'Toko Sembako Barokah', 'Semarang'], ['C-002', 'Warung Sejahtera Abadi', 'Jakarta'],
    ['C-003', 'CV Maju Jaya Makmur', 'Jakarta'], ['C-004', 'Toko Kelontong Rejeki', 'Surabaya'],
    ['C-005', 'PT Sumber Pangan Nusantara', 'Bekasi'], ['C-006', 'Grosir Pasar Induk Kramat Jati', 'Jakarta'],
    ['C-007', 'Toko Amanah Jaya', 'Semarang'], ['C-008', 'UD Berkah Selalu', 'Surabaya'],
    ['C-009', 'Minimarket Ceria', 'Bekasi'], ['C-010', 'Toko Grosir Makmur', 'Semarang'],
    ['C-011', 'PT Distribusi Cahaya Timur', 'Surabaya'], ['C-012', 'Warung Makan Sederhana 24', 'Jakarta'],
    ['C-013', 'Toko Bahan Pokok Untung', 'Semarang'], ['C-014', 'CV Niaga Bersama', 'Jakarta'],
    ['C-015', 'Koperasi Karyawan Sejahtera', 'Bekasi'], ['C-016', 'Toko 99 Bersinar', 'Surabaya'],
    ['C-017', 'PT Retail Harapan Bangsa', 'Jakarta'], ['C-018', 'Grosir Kilat Pantura', 'Semarang'],
    ['C-019', 'Toko Sembako Khas Bojonegoro', 'Surabaya'], ['C-020', 'UD Tani Makmur', 'Bekasi'],
  ]
  const customers: Record<string, string> = {}
  for (const [code, name, city] of customerDefs) {
    const c = await prisma.customer.create({
      data: {
        tenantId: tenant.id, code, name, city,
        phone: `0812-${randInt(1000, 9999)}-${randInt(100, 999)}`,
        creditLimit: randInt(10, 100) * 1000000, paymentTermDays: pick([0, 14, 30, 30, 45]),
      },
    })
    customers[code] = c.id
  }
  const supplierDefs = [
    ['S-001', 'PT Indofood Sukses Makmur Tbk'], ['S-002', 'PT Sinar Sosro'], ['S-003', 'PT Unilever Indonesia Tbk'],
    ['S-004', 'PT Wings Surya Investama'], ['S-005', 'PT Mayora Indah Tbk'], ['S-006', 'PT Charoen Pokphand Indonesia'],
    ['S-007', 'PT Wilmar Nabati Indonesia'], ['S-008', 'PT Tiga Pilar Sejahtera Food'], ['S-009', 'PT Kino Indonesia Tbk'],
    ['S-010', 'PT Parit Padang Global'],
  ]
  const suppliers: Record<string, string> = {}
  for (const [code, name] of supplierDefs) {
    const s = await prisma.supplier.create({
      data: { tenantId: tenant.id, code, name, paymentTermDays: pick([14, 30, 30, 45, 60]) },
    })
    suppliers[code] = s.id
  }

  console.log('COA + mappings + payment accounts...')
  const acc = async (code: string, name: string, type: string, subtype?: string) => {
    const a = await prisma.account.create({ data: { tenantId: tenant.id, code, name, type, subtype } })
    return a.id
  }
  const accIds: Record<string, string> = {}
  accIds.CASH = await acc('1-1000', 'Kas', 'ASSET', 'CASH')
  accIds.BCA = await acc('1-1010', 'Bank BCA', 'ASSET', 'BANK')
  accIds.MANDIRI = await acc('1-1020', 'Bank Mandiri', 'ASSET', 'BANK')
  accIds.AR = await acc('1-1100', 'Piutang Usaha', 'ASSET', 'AR')
  accIds.INVENTORY = await acc('1-1300', 'Persediaan Barang Dagang', 'ASSET', 'INVENTORY')
  accIds.TAX_IN = await acc('1-1400', 'PPN Masukan', 'ASSET', 'TAX')
  accIds.AP = await acc('2-1000', 'Utang Usaha', 'LIABILITY', 'AP')
  accIds.TAX_OUT = await acc('2-1100', 'PPN Keluaran', 'LIABILITY', 'TAX')
  accIds.MODAL = await acc('3-1000', 'Modal Disetor', 'EQUITY')
  accIds.REVENUE = await acc('4-1000', 'Pendapatan Penjualan', 'REVENUE')
  accIds.DISCOUNT = await acc('4-1100', 'Potongan Penjualan', 'REVENUE')
  accIds.COGS = await acc('5-1000', 'Harga Pokok Penjualan', 'EXPENSE', 'COGS')
  accIds.SALARY = await acc('5-2000', 'Beban Gaji & Tunjangan', 'EXPENSE')
  accIds.RENT = await acc('5-2100', 'Beban Sewa Gudang & Kantor', 'EXPENSE')
  accIds.UTILITY = await acc('5-2200', 'Beban Listrik, Air & Telekomunikasi', 'EXPENSE')
  accIds.TRANSPORT = await acc('5-2300', 'Beban Transportasi & Pengiriman', 'EXPENSE')
  accIds.SUPPLIES = await acc('5-2400', 'Beban Perlengkapan', 'EXPENSE')
  accIds.INV_ADJ = await acc('5-9000', 'Selisih Penyesuaian Persediaan', 'EXPENSE')
  for (const [key, accountId] of Object.entries({
    SALES_REVENUE: accIds.REVENUE, SALES_DISCOUNT: accIds.DISCOUNT, AR: accIds.AR, INVENTORY: accIds.INVENTORY,
    COGS: accIds.COGS, AP: accIds.AP, TAX_OUT: accIds.TAX_OUT, TAX_IN: accIds.TAX_IN,
    CASH: accIds.CASH, BANK: accIds.BCA, INVENTORY_ADJUSTMENT: accIds.INV_ADJ,
  })) {
    await prisma.accountMapping.create({ data: { tenantId: tenant.id, key, accountId } })
  }
  const accKas = await prisma.paymentAccount.create({ data: { tenantId: tenant.id, code: 'KAS', name: 'Kas Harian', type: 'CASH', accountId: accIds.CASH } })
  const accBca = await prisma.paymentAccount.create({ data: { tenantId: tenant.id, code: 'BCA', name: 'Bank BCA Utama', type: 'BANK', accountId: accIds.BCA, bankName: 'BCA', accountNo: '5480xxxx881' } })
  await prisma.paymentAccount.create({ data: { tenantId: tenant.id, code: 'MANDIRI', name: 'Bank Mandiri Operasional', type: 'BANK', accountId: accIds.MANDIRI, bankName: 'Mandiri', accountNo: '1270xxxx552' } })

  console.log('Approval workflow (Purchase Request)...')
  const prWorkflow = await prisma.approvalWorkflow.create({
    data: { tenantId: tenant.id, documentType: 'PURCHASE_REQUEST', name: 'Alur Persetujuan Permintaan Pembelian' },
  })
  await prisma.approvalStep.create({ data: { workflowId: prWorkflow.id, level: 1, name: 'Manajer Pembelian', approverRoleCode: 'PURCHASING_MANAGER', minAmount: 0 } })
  await prisma.approvalStep.create({ data: { workflowId: prWorkflow.id, level: 2, name: 'Manajer Keuangan (≥ Rp 50jt)', approverRoleCode: 'FINANCE_MANAGER', minAmount: 50000000 } })

  console.log('Opening capital + stock...')
  const owner = seedCtx('owner@nusantara.co.id')
  const finance = seedCtx('finance@nusantara.co.id')
  await prisma.$transaction(async (tx) => {
    // cash capital: Kas 150jt, BCA 350jt, Mandiri 120jt
    await postJournal(tx, owner, {
      date: daysAgo(178), description: "Setoran modal awal perusahaan",
      sourceType: 'OPENING', sourceId: tenant.id,
      lines: [
        { accountId: accIds.CASH, debit: 150000000 }, { accountId: accIds.BCA, debit: 350000000 },
        { accountId: accIds.MANDIRI, debit: 120000000 }, { accountId: accIds.MODAL, credit: 620000000 },
      ],
    })
  })

  const stockPlan: [string, string, number, number][] = []
  for (const p of products) {
    const def = productDefs.find((d) => d[0] === p.code)!
    // every product stocked in all 3 warehouses (primary warehouse gets the most)
    const [q1, q2, q3] = [randInt(1200, 2500), randInt(500, 1000), randInt(400, 900)]
    stockPlan.push([whJak.id, p.id, q1, def[3]], [whSmg.id, p.id, q2, def[3]], [whSby.id, p.id, q3, def[3]])
  }
  await prisma.$transaction(async (tx) => {
    let totalValue = new P.Decimal(0)
    for (const [wh, productId, qty, cost] of stockPlan) {
      await applyMovement(tx, owner, { warehouseId: wh, productId, qty, unitCost: cost, type: 'OPENING', refType: 'OPENING_BALANCE', note: 'Saldo awal' })
      totalValue = totalValue.plus(D(qty).times(D(cost)))
    }
    await postJournal(tx, owner, {
      date: daysAgo(178), description: "Saldo awal persediaan gudang",
      sourceType: 'OPENING', sourceId: tenant.id,
      lines: [
        { accountId: accIds.INVENTORY, debit: totalValue },
        { accountId: accIds.MODAL, credit: totalValue },
      ],
    })
    console.log('Opening stock value:', totalValue.toFixed(2))
  })

  console.log('Purchasing cycles (PO→GR→SI→SP)...')
  const purchasing = seedCtx('purchasing@nusantara.co.id')
  for (let cycle = 0; cycle < 10; cycle++) {
    const supplierCodes = Object.keys(suppliers)
    const supplierId = suppliers[pick(supplierCodes)]
    const wh = pick([whJak.id, whSmg.id, whSby.id])
    const poDate = daysAgo(randInt(20, 170))
    const poProducts = [...new Set(Array.from({ length: randInt(3, 6) }, () => pick(products)))]
    const items = poProducts.map((p) => {
      const def = productDefs.find((d) => d[0] === p.code)!
      const qty = randInt(100, 400)
      return { productId: p.id, qty, price: def[3] }
    })
    await prisma.$transaction(async (tx) => {
      const subtotal = items.reduce((a, i) => a.plus(D(i.qty).times(D(i.price))), new P.Decimal(0))
      const tax = subtotal.times(0.11).toDecimalPlaces(2)
      const code = await nextDocNumber(tx, purchasing.tenantId, 'PO')
      const po = await tx.purchaseOrder.create({
        data: {
          tenantId: tenant.id, code, supplierId, warehouseId: wh, orderDate: poDate,
          status: 'CONFIRMED', createdBy: purchasing.userId,
          subtotal: subtotal.toDecimalPlaces(2), taxAmount: tax, total: subtotal.plus(tax).toDecimalPlaces(2),
          items: { create: items.map((i) => ({ productId: i.productId, qty: D(i.qty), price: D(i.price), subtotal: D(i.qty).times(D(i.price)), total: D(i.qty).times(D(i.price)) })) },
        },
        include: { items: true },
      })
      const { goodsReceipt } = await postGoodsReceipt(tx, purchasing, {
        purchaseOrderId: po.id, receivedDate: new Date(poDate.getTime() + 5 * 86400_000),
        lines: po.items.map((i) => ({ purchaseOrderItemId: i.id, qty: Number(i.qty) })),
      })
      const invoice = await postSupplierInvoiceFromOrder(tx, purchasing, { purchaseOrderId: po.id, invoiceDate: new Date(poDate.getTime() + 6 * 86400_000) })
      // payment mix realistis: 60% lunas, 20% parsial, 20% belum dibayar (AP aging)
      const pr = rand()
      if (pr < 0.6) {
        await postSupplierPayment(tx, finance, {
          supplierId, method: 'BANK_TRANSFER', paymentAccountId: accBca.id,
          amount: Number(invoice.total), paymentDate: new Date(poDate.getTime() + 30 * 86400_000),
          allocations: [{ invoiceId: invoice.id, amount: Number(invoice.total) }],
        })
      } else if (pr < 0.8) {
        const part = Math.round(Number(invoice.total) * 0.5)
        await postSupplierPayment(tx, finance, {
          supplierId, method: 'BANK_TRANSFER', paymentAccountId: accBca.id,
          amount: part, paymentDate: new Date(poDate.getTime() + 25 * 86400_000),
          allocations: [{ invoiceId: invoice.id, amount: part }],
        })
      }
      console.log(`PO ${code}: ${goodsReceipt.code} → SI ${invoice.code}`)
    })
  }

  console.log('Sales cycles (SO→DO→INV→CP)...')
  const salesMgr = seedCtx('sales@nusantara.co.id')
  const salesStaff = seedCtx('sales2@nusantara.co.id')
  const customerCodes = Object.keys(customers)
  for (let i = 0; i < 40; i++) {
    const seller = i % 3 === 0 ? salesMgr : salesStaff
    const customerId = customers[pick(customerCodes)]
    const wh = pick([whJak.id, whSmg.id, whSby.id])
    const soDate = daysAgo(randInt(2, 170))
    const soProducts = [...new Set(Array.from({ length: randInt(2, 5) }, () => pick(products)))]
    // 15% order dikirim parsial (60%) untuk demo partial delivery & SO aktif
    const partialDelivery = rand() < 0.15
    try {
      await prisma.$transaction(async (tx) => {
        const items = soProducts.map((p) => ({ productId: p.id, qty: randInt(15, 120), price: p.price }))
        const lineTotals = items.map((it) => ({ subtotal: D(it.qty).times(D(it.price)).toDecimalPlaces(2) }))
        const subtotal = lineTotals.reduce((a, l) => a.plus(l.subtotal), new P.Decimal(0))
        const tax = subtotal.times(0.11).toDecimalPlaces(2)
        const code = await nextDocNumber(tx, seller.tenantId, 'SO')
        const so = await tx.salesOrder.create({
          data: {
            tenantId: tenant.id, code, customerId, warehouseId: wh, orderDate: soDate,
            paymentType: pick(['CASH', 'CREDIT']), status: 'DRAFT', createdBy: seller.userId,
            subtotal: subtotal.toDecimalPlaces(2), taxAmount: tax, total: subtotal.plus(tax).toDecimalPlaces(2),
            items: { create: items.map((it) => ({ productId: it.productId, qty: D(it.qty), price: D(it.price), subtotal: D(it.qty).times(D(it.price)).toDecimalPlaces(2), total: D(it.qty).times(D(it.price)).toDecimalPlaces(2) })) },
          },
          include: { items: true },
        })
        await confirmSalesOrder(tx, seller, so.id)
        const { deliveryOrder, salesOrder: updatedSo } = await postDelivery(tx, seller, {
          salesOrderId: so.id,
          deliveryDate: new Date(soDate.getTime() + 3 * 86400_000),
          lines: so.items.map((it) => ({
            salesOrderItemId: it.id,
            qty: partialDelivery ? Math.max(1, Math.floor(Number(it.qty) * 0.6)) : Number(it.qty),
          })),
        })
        const invoice = await postInvoiceFromOrder(tx, seller, { salesOrderId: updatedSo.id, invoiceDate: new Date(soDate.getTime() + 3 * 86400_000) })
        const r = rand()
        if (r < 0.5) {
          await postCustomerPayment(tx, finance, {
            customerId, method: pick(['BANK_TRANSFER', 'CASH']), paymentAccountId: r < 0.25 ? accBca.id : accKas.id,
            amount: Number(invoice.total), paymentDate: new Date(soDate.getTime() + 15 * 86400_000),
            allocations: [{ invoiceId: invoice.id, amount: Number(invoice.total) }],
          })
        } else if (r < 0.75) {
          const part = Math.round(Number(invoice.total) * 0.6)
          await postCustomerPayment(tx, finance, {
            customerId, method: 'BANK_TRANSFER', paymentAccountId: accBca.id,
            amount: part, paymentDate: new Date(soDate.getTime() + 20 * 86400_000),
            allocations: [{ invoiceId: invoice.id, amount: part }],
          })
        }
        console.log(`SO ${code}: DO ${deliveryOrder.code} → INV ${invoice.code}`)
      })
    } catch (e) {
      console.warn('  skipped one sales cycle:', (e as Error).message)
    }
  }

  // Booster: order November bernilai lebih besar (fully paid) agar dashboard tampak sehat
  console.log('November booster orders...')
  for (let i = 0; i < 8; i++) {
    const customerId = customers[pick(customerCodes)]
    const wh = pick([whJak.id, whSmg.id, whSby.id])
    const soDate = daysAgo(randInt(1, 22))
    const soProducts = [...new Set(Array.from({ length: randInt(3, 5) }, () => pick(products)))]
    try {
      await prisma.$transaction(async (tx) => {
        const items = soProducts.map((p) => ({ productId: p.id, qty: randInt(150, 350), price: p.price }))
        const subtotal = items.reduce((a, it) => a.plus(D(it.qty).times(D(it.price))), new P.Decimal(0)).toDecimalPlaces(2)
        const tax = subtotal.times(0.11).toDecimalPlaces(2)
        const code = await nextDocNumber(tx, salesMgr.tenantId, 'SO')
        const so = await tx.salesOrder.create({
          data: {
            tenantId: tenant.id, code, customerId, warehouseId: wh, orderDate: soDate,
            paymentType: 'CASH', status: 'DRAFT', createdBy: salesMgr.userId,
            subtotal, taxAmount: tax, total: subtotal.plus(tax),
            items: { create: items.map((it) => ({ productId: it.productId, qty: D(it.qty), price: D(it.price), subtotal: D(it.qty).times(D(it.price)).toDecimalPlaces(2), total: D(it.qty).times(D(it.price)).toDecimalPlaces(2) })) },
          },
          include: { items: true },
        })
        await confirmSalesOrder(tx, salesMgr, so.id)
        const { salesOrder: updatedSo } = await postDelivery(tx, salesMgr, {
          salesOrderId: so.id,
          deliveryDate: new Date(soDate.getTime() + 2 * 86400_000),
          lines: so.items.map((it) => ({ salesOrderItemId: it.id, qty: Number(it.qty) })),
        })
        const invoice = await postInvoiceFromOrder(tx, salesMgr, { salesOrderId: updatedSo.id, invoiceDate: new Date(soDate.getTime() + 2 * 86400_000) })
        await postCustomerPayment(tx, finance, {
          customerId, method: 'BANK_TRANSFER', paymentAccountId: accBca.id,
          amount: Number(invoice.total), paymentDate: new Date(soDate.getTime() + 5 * 86400_000),
          allocations: [{ invoiceId: invoice.id, amount: Number(invoice.total) }],
        })
        console.log('  booster SO', code)
      })
    } catch (e) {
      console.warn('  booster skip:', (e as Error).message.slice(0, 60))
    }
  }

  console.log('Operating expenses (jurnal manual)...')
  await prisma.$transaction(async (tx) => {
    const months = [daysAgo(165), daysAgo(135), daysAgo(105), daysAgo(75), daysAgo(45), daysAgo(15)]
    for (const d of months) {
      await postJournal(tx, finance, {
        date: d, description: 'Beban sewa gudang bulanan', sourceType: 'EXPENSE',
        lines: [{ accountId: accIds.RENT, debit: 8000000 }, { accountId: accIds.BCA, credit: 8000000 }],
      })
      await postJournal(tx, finance, {
        date: d, description: 'Pembayaran gaji karyawan', sourceType: 'EXPENSE',
        lines: [{ accountId: accIds.SALARY, debit: 24000000 }, { accountId: accIds.MANDIRI, credit: 24000000 }],
      })
      await postJournal(tx, finance, {
        date: d, description: 'Beban listrik, air dan telepon', sourceType: 'EXPENSE',
        lines: [{ accountId: accIds.UTILITY, debit: 2500000 }, { accountId: accIds.CASH, credit: 2500000 }],
      })
      await postJournal(tx, finance, {
        date: d, description: 'Beban transportasi pengiriman', sourceType: 'EXPENSE',
        lines: [{ accountId: accIds.TRANSPORT, debit: 4500000 }, { accountId: accIds.CASH, credit: 4500000 }],
      })
    }
  })


  console.log('Module baru: akun mapping HR/Aset, karyawan, aset tetap, knowledge base, platform admin...')
  // akun tambahan untuk depresiasi & payroll
  accIds.ACCUM_DEP = await acc('1-1500', 'Akumulasi Depresiasi', 'ASSET')
  accIds.DEP_EXP = await acc('5-3000', 'Beban Depresiasi', 'EXPENSE')
  accIds.SALARY_PAYABLE = await acc('2-2000', 'Utang Gaji', 'LIABILITY')
  for (const [key, accountId] of Object.entries({
    ACCUM_DEPRECIATION: accIds.ACCUM_DEP, DEPRECIATION_EXPENSE: accIds.DEP_EXP,
    SALARY_EXPENSE: accIds.SALARY, SALARY_PAYABLE: accIds.SALARY_PAYABLE,
  })) {
    await prisma.accountMapping.create({ data: { tenantId: tenant.id, key, accountId } })
  }

  // karyawan (HR/payroll demo) — komponen configurable, bukan hardcode pajak
  type Comp = { name: string; amount: number }
  const employeeDefs: [string, string, string, string, number, Comp[], Comp[]][] = [
    ['E-001', 'Bambang Wijaya', 'Manajer Gudang', 'Operasional', 8500000, [{ name: 'Tunjangan Transport', amount: 750000 }], [{ name: 'BPJS Karyawan', amount: 320000 }]],
    ['E-002', 'Joko Prasetyo', 'Manajer Penjualan', 'Penjualan', 9500000, [{ name: 'Tunjangan Transport', amount: 750000 }, { name: 'Tunjangan Komunikasi', amount: 300000 }], [{ name: 'BPJS Karyawan', amount: 360000 }]],
    ['E-003', 'Rina Marlina', 'Staf Keuangan', 'Keuangan', 6000000, [{ name: 'Tunjangan Transport', amount: 500000 }], [{ name: 'BPJS Karyawan', amount: 240000 }]],
    ['E-004', 'Hendra Gunawan', 'Staf Pembelian', 'Pembelian', 5800000, [{ name: 'Tunjangan Transport', amount: 500000 }], [{ name: 'BPJS Karyawan', amount: 230000 }]],
    ['E-005', 'Dewi Lestari', 'Manajer Keuangan', 'Keuangan', 12000000, [{ name: 'Tunjangan Transport', amount: 1000000 }], [{ name: 'BPJS Karyawan', amount: 420000 }]],
  ]
  for (const [code, name, position, department, base, allow, ded] of employeeDefs) {
    await prisma.employee.create({
      data: {
        tenantId: tenant.id, code, name, position, department,
        email: code.toLowerCase() + '@nusantara.co.id', hireDate: daysAgo(randInt(400, 1200)),
        baseSalary: base, allowancesJson: JSON.stringify(allow), deductionsJson: JSON.stringify(ded),
      },
    })
  }
  // user HR (membership + role)
  {
    const user = await prisma.user.create({ data: { email: 'hr@nusantara.co.id', name: 'Siti Rahma', passwordHash } })
    const membership = await prisma.tenantUser.create({ data: { tenantId: tenant.id, userId: user.id } })
    await prisma.userRole.create({ data: { userId: membership.id, roleId: roles.HR_MANAGER.id, tenantId: tenant.id } })
  }
  // platform admin (tanpa tenant membership)
  await prisma.user.create({ data: { email: 'platform@orvanta.business', name: 'Platform Admin', passwordHash, isPlatformAdmin: true } })

  // aset tetap (register; depresiasi dijalankan via UI)
  await prisma.fixedAsset.create({ data: { tenantId: tenant.id, code: 'FA-001', name: 'Mobil DistribusiEngkel', category: 'Kendaraan', acquisitionDate: daysAgo(700), cost: 180000000, salvageValue: 30000000, usefulLifeMonths: 96, createdBy: users['owner@nusantara.co.id'].userId } })
  await prisma.fixedAsset.create({ data: { tenantId: tenant.id, code: 'FA-002', name: 'Rak Gudang Heavy Duty (3 bay)', category: 'Perlengkapan Gudang', acquisitionDate: daysAgo(500), cost: 60000000, salvageValue: 6000000, usefulLifeMonths: 60, createdBy: users['owner@nusantara.co.id'].userId } })
  await prisma.fixedAsset.create({ data: { tenantId: tenant.id, code: 'FA-003', name: 'Forklift 2 Ton', category: 'Peralatan', acquisitionDate: daysAgo(300), cost: 240000000, salvageValue: 60000000, usefulLifeMonths: 84, createdBy: users['owner@nusantara.co.id'].userId } })

  // knowledge base sample (SOP)
  const sopContent = [
    'SOP Retur Penjualan PT Nusantara Distribusi Indonesia.',
    '1. Retur hanya diproses untuk barang dengan faktur terposting dan masih ada sisa tagihan.',
    '2. Gudang memverifikasi kondisi barang sebelum penerimaan retur.',
    '3. Finance memposting retur di modul Sales melalui API retur; jurnal reversi piutang dibuat otomatis.',
    '4. Barang retur masuk stok dengan harga rata-rata tertimbang (WAC) saat itu.',
    '5. Retur atas faktur yang sudah lunas penuh memerlukan proses refund manual oleh Finance Manager.',
    '',
    'SOP Pembelian: Purchase Request dibuat oleh staf, disetujui Purchasing Manager; di atas Rp 50 juta memerlukan persetujuan Finance Manager.',
    'Goods receipt harus dibuat dalam 2 hari kerja setelah barang datang. Supplier invoice dicocokkan dengan PO dan GR (three-way matching).',
    '',
    'Kebijakan kas: pembayaran di atas Rp 100 juta wajib dual approval Finance Manager dan Director. Kas harian maksimal Rp 20 juta, sisanya disetor ke bank.',
  ].join('\n')
  const doc = await prisma.knowledgeDocument.create({
    data: { tenantId: tenant.id, title: 'SOP Retur, Pembelian & Kebijakan Kas', sourceType: 'PASTE', content: sopContent, uploadedBy: users['owner@nusantara.co.id'].userId },
  })
  const paras = sopContent.split('\n').filter((p: string) => p.trim().length > 20)
  for (let i = 0; i < paras.length; i++) {
    await prisma.knowledgeChunk.create({ data: { tenantId: tenant.id, documentId: doc.id, idx: i, text: paras[i] } })
  }

  console.log('Module baru selesai.')

  console.log('One pending Purchase Request (untuk demo approval)...')
  await prisma.$transaction(async (tx) => {
    const purchasingMgr = seedCtx('purchasing@nusantara.co.id')
    const code = await nextDocNumber(tx, tenant.id, 'PR')
    const needed = products.slice(0, 3)
    const pr = await tx.purchaseRequest.create({
      data: {
        tenantId: tenant.id, code, branchId: bJak.id, status: 'DRAFT', requestedBy: purchasingMgr.userId,
        requestDate: new Date(), neededBy: new Date(Date.now() + 7 * 86400_000), notes: 'Restock cepat produk laris mingguan',
        items: { create: needed.map((p) => ({ productId: p.id, qty: D(300), estPrice: D(productDefs.find((d) => d[0] === p.code)![3]) })) },
      },
      include: { items: true },
    })
    const total = pr.items.reduce((a, i) => a.plus(D(i.qty).times(D(i.estPrice))), new P.Decimal(0))
    await submitForApproval(tx, purchasingMgr, 'PURCHASE_REQUEST', pr.id, pr.code, total)
  })

  console.log('Notifications cleared; done.')
  const counts = {
    products: await prisma.product.count(), customers: await prisma.customer.count(),
    suppliers: await prisma.supplier.count(), users: await prisma.user.count(),
    salesOrders: await prisma.salesOrder.count(), invoices: await prisma.salesInvoice.count(),
    journals: await prisma.journalEntry.count(), movements: await prisma.stockMovement.count(),
  }
  console.log('Seed summary:', counts)
}

main()
  .catch((e) => { console.error(e); process.exit(1) })
  .finally(() => prisma.$disconnect())
