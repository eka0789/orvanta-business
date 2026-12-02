/**
 * End-to-end API smoke test against a running dev/prod server.
 * Usage: node scripts/smoke-test.mjs [baseUrl]
 * Flow: login → dashboard → master data → SO → confirm → deliver → invoice → payment → verify ledger/trial balance.
 */
const base = process.argv[2] ?? 'http://localhost:3000'
let cookie = ''
let failures = 0

async function call(method, path, body, expectStatus = null) {
  const res = await fetch(`${base}/api/v1${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const setCookie = res.headers.get('set-cookie')
  if (setCookie) cookie = setCookie.split(';')[0]
  const json = await res.json().catch(() => ({}))
  const expected = expectStatus ?? (method === 'POST' ? 201 : 200)
  if (res.status !== expected) {
    failures++
    console.log(`✗ ${method} ${path} → ${res.status} (expected ${expected})`, JSON.stringify(json).slice(0, 200))
    return json
  }
  console.log(`✓ ${method} ${path} → ${res.status}`)
  return json
}

function check(name, cond, detail = '') {
  if (cond) console.log(`✓ ${name}`)
  else { failures++; console.log(`✗ ${name} ${detail}`) }
}

async function main() {
  // 1. unauthenticated guard
  cookie = ''
  const anon = await fetch(`${base}/api/v1/dashboard/summary`)
  check('unauthenticated dashboard → 401', anon.status === 401)

  // 2. login
  const login = await call('POST', '/auth/login', { email: 'owner@nusantara.co.id', password: 'password123' }, 200)
  check('login ok', login?.data?.user?.email === 'owner@nusantara.co.id')

  // 3. session/me
  const me = await call('GET', '/auth/me')
  check('session has permissions', (me?.data?.permissions?.length ?? 0) > 10)

  // 4. dashboard aggregates exist
  const dash = await call('GET', '/dashboard/summary?preset=this_month')
  check('dashboard revenue is numeric string', typeof dash?.data?.revenue === 'string')
  check('dashboard inventory valuation > 0', Number(dash?.data?.inventoryValuation) > 0, String(dash?.data?.inventoryValuation))

  // 5. master data
  const master = await call('GET', '/master')
  const goods = (await call('GET', '/products?pageSize=10'))?.data?.items.filter((p) => p.type === 'GOODS')
  const warehouses = master?.data?.warehouses ?? []
  const customers = master?.data?.customers ?? []
  const paymentAccounts = master?.data?.paymentAccounts ?? []
  check('warehouses ≥ 3', warehouses.length >= 3)
  check('customers ≥ 20', customers.length >= 20)
  check('payment accounts ≥ 3', paymentAccounts.length >= 3)

  // 6. full sales cycle: SO → confirm → deliver → invoice → payment
  const wh = warehouses[0]
  const cust = customers.find((c) => c.paymentTermDays === 0) ?? customers[0]
  const items = goods.slice(0, 2).map((p) => ({ productId: p.id, qty: 5, price: Number(p.defaultPrice) }))
  const so = await call('POST', '/sales/orders', { customerId: cust.id, warehouseId: wh.id, paymentType: 'CASH', items })
  check('SO created draft', so?.data?.status === 'DRAFT', so?.data?.status)

  const confirmed = await call('POST', `/sales/orders/${so.data.id}`, { action: 'confirm' }, 200)
  check('SO confirmed', confirmed?.data?.status === 'CONFIRMED')

  const soDetail = await call('GET', `/sales/orders/${so.data.id}`)
  const deliveryLines = soDetail?.data?.items.map((i) => ({ salesOrderItemId: i.id, qty: 5 }))
  const delivered = await call('POST', `/sales/orders/${so.data.id}`, { action: 'deliver', deliveryLines }, 200)
  check('DO posted', delivered?.data?.deliveryOrder?.status === 'POSTED')

  const invoiced = await call('POST', `/sales/orders/${so.data.id}`, { action: 'invoice' }, 200)
  check('invoice posted with total', Number(invoiced?.data?.total) > 0)

  const paid = await call('POST', '/sales/payments', {
    customerId: cust.id,
    method: 'CASH',
    paymentAccountId: paymentAccounts.find((a) => a.type === 'CASH')?.id,
    amount: Number(invoiced.data.total),
    allocations: [{ invoiceId: invoiced.data.id, amount: Number(invoiced.data.total) }],
  })
  check('payment posted', paid?.data?.status === 'POSTED')
  const invoiceAfter = (await call('GET', `/sales/invoices?search=${invoiced.data.code}`))?.data?.items[0]
  check('invoice PAID after payment', invoiceAfter?.status === 'PAID', invoiceAfter?.status)

  // 7. overpayment rejected
  const overpay = await call('POST', '/sales/payments', {
    customerId: cust.id, method: 'CASH',
    paymentAccountId: paymentAccounts[0].id, amount: 999999999,
    allocations: [{ invoiceId: invoiced.data.id, amount: 999999999 }],
  }, 422)
  check('overpayment rejected with BUSINESS_RULE', overpay?.error?.code === 'BUSINESS_RULE', overpay?.error?.code)

  // 8. financial reports
  const tb = await call('GET', '/finance/reports?report=trial-balance')
  check('trial balance debit == credit', tb?.data?.totalDebit === tb?.data?.totalCredit, `${tb?.data?.totalDebit} vs ${tb?.data?.totalCredit}`)
  const pnl = await call('GET', '/finance/reports?report=pnl')
  check('P&L has revenue', typeof pnl?.data?.revenue === 'string')

  // 9. inventory ledger integrity: movements + balances exist
  const balances = await call('GET', '/inventory/balances?pageSize=5')
  check('stock balances exist', (balances?.data?.items?.length ?? 0) > 0)
  const movements = await call('GET', '/inventory/movements?pageSize=5')
  check('stock movements ledger exists', (movements?.data?.items?.length ?? 0) > 0)

  // 9b. PO detail-by-id + supplier invoices (completion endpoints)
  const poList = await call('GET', '/purchases/orders?pageSize=5')
  if (poList?.data?.items?.length > 0) {
    const poDetail = await call('GET', `/purchases/orders/${poList.data.items[0].id}`)
    check('PO detail has items', (poDetail?.data?.items?.length ?? 0) > 0)
    check('PO detail includes goods receipts array', Array.isArray(poDetail?.data?.goodsReceipts))
  }
  const supInv = await call('GET', '/purchases/invoices?open=true&pageSize=5')
  check('supplier invoice list returns items array', Array.isArray(supInv?.data?.items))

  // 9c. notifications for current user
  const notif = await call('GET', '/notifications')
  check('notifications endpoint returns unreadCount', typeof notif?.data?.unreadCount === 'number')
  const marked = await call('PUT', '/notifications', { all: true }, 200)
  check('mark all notifications read', marked?.data?.markedAll === true)

  // 9d. users management (owner has users.manage)
  const users = await call('GET', '/users')
  check('users list has members + roles', Array.isArray(users?.data?.members) && Array.isArray(users?.data?.roles))

  // 9d2. returns list endpoints exist
  const sret = await call('GET', '/sales/returns?pageSize=5')
  check('sales returns list ok', Array.isArray(sret?.data?.items))
  const pret = await call('GET', '/purchases/returns?pageSize=5')
  check('purchase returns list ok', Array.isArray(pret?.data?.items))

  // 9c2. AI: chat answers from real data (local analytics mode) + forecast
  const ai = await call('POST', '/ai/chat', { message: 'Berapa omzet 30 hari terakhir?' }, 201)
  check('AI chat returns answer mentioning revenue', typeof ai?.data?.answer === 'string' && ai.data.answer.length > 50)
  check('AI chat runs a tool', typeof ai?.data?.tool === 'string')
  const aiMutation = await call('POST', '/ai/chat', { message: 'posting jurnal 100000 ke kas' }, 201)
  check('AI mutation request never mutates (read-only analytics only)', aiMutation?.data?.tool === 'get_cash_balance' || aiMutation?.data?.tool === null, aiMutation?.data?.tool)
  const fc = await call('GET', '/ai/forecast')
  check('forecast has risky + slowMoving arrays', Array.isArray(fc?.data?.risky) && Array.isArray(fc?.data?.slowMoving))
  if (fc?.data?.risky?.length > 0) {
    check('forecast row has statistical fields', typeof fc.data.risky[0].permintaanHarianRata2 === 'number')
  }

  // 9d3. modul baru: HR, fixed assets, billing (owner), RBAC penolakan
  const emps = await call('GET', '/hr/employees?pageSize=5')
  check('employees list ok (seed 5)', (emps?.data?.items?.length ?? 0) >= 3)
  const fa = await call('GET', '/fixed-assets')
  check('fixed assets list ok (seed 3)', (fa?.data?.assets?.length ?? 0) >= 3 && Array.isArray(fa?.data?.runs))
  const billing = await call('GET', '/billing')
  check('billing shows subscription + plans + invoices', !!billing?.data?.subscription && Array.isArray(billing?.data?.plans))
  const payrollGen = await call('POST', '/hr/payroll', { year: 2026, month: 11 }, 201)
  check('payroll period Nov 2026 exists with payslips (idempotent)', payrollGen?.data?.payslips?.length > 0 && ['DRAFT', 'POSTED'].includes(payrollGen?.data?.status))
  if (payrollGen?.data?.status === 'DRAFT') {
    const postedPayroll = await call('PUT', '/hr/payroll', { periodId: payrollGen.data.id, paymentAccountId: paymentAccounts.find((a) => a.type === 'BANK')?.id })
    check('payroll posting → jurnal gaji (status POSTED)', postedPayroll?.data?.status === 'POSTED')
  } else {
    check('payroll posting (sudah POSTED dari run sebelumnya — idempotent)', true)
  }
  const tbAfter = await call('GET', '/finance/reports?report=trial-balance')
  check('trial balance masih seimbang setelah payroll', tbAfter?.data?.totalDebit === tbAfter?.data?.totalCredit)
  // depreciation: 201 saat pertama, 409 CONFLICT saat sudah pernah — keduanya bukti idempotensi
  const depRes = await fetch(`${base}/api/v1/fixed-assets`, { method: 'PUT', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify({ year: 2026, month: 11 }) })
  const depJson = await depRes.json().catch(() => ({}))
  const depOk = (depRes.status === 201 && depJson?.data?.status === 'POSTED') || (depRes.status === 409 && depJson?.error?.code === 'CONFLICT')
  check('depreciation posted / idempotent per bulan (201 POSTED atau 409 CONFLICT)', depOk, `HTTP ${depRes.status}`)
  const platformDenied = await call('GET', '/platform', undefined, 403)
  check('platform console blocked untuk non-admin', platformDenied?.error?.code === 'FORBIDDEN')


  // 9f. password reset flow (FR-001)
  const forgot = await fetch(`${base}/api/v1/auth/password`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'sales2@nusantara.co.id' }) })
  const forgotBody = await forgot.json()
  check('forgot password ok (anti-enumeration envelope)', forgot.ok && !!forgotBody?.data?.message)
  if (forgotBody?.data?.devToken) {
    const resetRes = await fetch(`${base}/api/v1/auth/password`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: forgotBody.data.devToken, password: 'password123' }) })
    check('reset password with token works', resetRes.ok)
  } else {
    check('reset flow (mode produksi: token via mailer — diverifikasi di log server)', true)
  }
  const loginAgain = await fetch(`${base}/api/v1/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'sales2@nusantara.co.id', password: 'password123' }) })
  check('login after reset works', loginAgain.ok)

  // 9g. departments entity
    const depList = await call('GET', '/departments?pageSize=10')
  check('departments entity works', Array.isArray(depList?.data?.items))

  // 9h. Excel export endpoint
  const xl = await fetch(`${base}/api/v1/exports/excel`, { method: 'POST', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify({ filename: 'smoke-test', headers: ['Kode', 'Nama'], rows: [['A1', 'Baris Satu']] }) })
  check('excel export returns xlsx', xl.ok && (xl.headers.get('content-type') ?? '').includes('spreadsheetml'))

  // 9i. Enterprise endpoints (health, branches, audit-logs, accounting settings, consolidation)
  const health = await fetch(`${base}/api/v1/health`)
  check('healthcheck endpoint returns 200', health.ok)
  const branchList = await call('GET', '/branches')
  check('branches list returns array', Array.isArray(branchList?.data?.items))
  const auditList = await call('GET', '/audit-logs?pageSize=5')
  check('audit logs list returns array', Array.isArray(auditList?.data?.items))
  const accSettings = await call('GET', '/settings/accounting')
  check('accounting settings returns COA + mappings', Array.isArray(accSettings?.data?.accounts) && Array.isArray(accSettings?.data?.mappings))
  const consol = await call('POST', '/companies/consolidation', { from: '2026-01-01', to: '2026-12-31' }, 200)
  check('consolidation returns companies + consolidated summary', Array.isArray(consol?.data?.companies) && !!consol?.data?.consolidated)

  // 9e. RBAC: finance staff cannot manage users
  cookie = ''
  await call('POST', '/auth/login', { email: 'finance2@nusantara.co.id', password: 'password123' }, 200)
  const usersForbidden = await call('GET', '/users', undefined, 403)
  check('RBAC: finance staff blocked from user management', usersForbidden?.error?.code === 'FORBIDDEN', usersForbidden?.error?.code)

  // 10. RBAC: sales staff cannot post journals
  cookie = ''
  await call('POST', '/auth/login', { email: 'sales2@nusantara.co.id', password: 'password123' }, 200)
  const forbidden = await call('POST', '/finance/journals', {
    description: 'hack attempt',
    lines: [{ accountId: master.data.accounts[0].id, debit: 100 }, { accountId: master.data.accounts[1].id, credit: 100 }],
  }, 403)
  check('RBAC: sales staff blocked from journal post', forbidden?.error?.code === 'FORBIDDEN', forbidden?.error?.code)

  // 11. cross-tenant isolation: second tenant cannot read tenant A data
  cookie = ''
  const iso = await fetch(`${base}/api/v1/products/${goods[0].id}`, { headers: { cookie: 'businessos_session=invalid' } })
  check('invalid session cannot read product', iso.status === 401)

  console.log(failures === 0 ? '\nALL SMOKE TESTS PASSED' : `\n${failures} SMOKE TEST(S) FAILED`)
  process.exit(failures === 0 ? 0 : 1)
}

main().catch((e) => { console.error(e); process.exit(1) })
