# BusinessOS AI — REST API v1

Basis: `/api/v1`. Format respons seragam:

```jsonc
// sukses
{ "ok": true, "data": { ... } }
// list
{ "ok": true, "data": { "items": [...], "pagination": { "page": 1, "pageSize": 25, "total": 130 } } }
// error
{ "ok": false, "error": { "code": "BUSINESS_RULE", "message": "...", "details": [...] } }
```

Kode error: `VALIDATION_ERROR` (422), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `CONFLICT` (409), `BUSINESS_RULE` (422), `RATE_LIMITED` (429), `INTERNAL` (500).

Auth: cookie `businessos_session` (httpOnly JWT). Tenant selalu dari session server-side.

| Endpoint | Method | Permission | Catatan |
|---|---|---|---|
| `/auth/login` | POST | public | rate-limit 10/menit/IP; set cookie |
| `/auth/logout` | POST | auth | revoke session row |
| `/auth/me` | GET | auth | user, roles, permissions, tenant, branches |
| `/dashboard/summary` | GET | dashboard.view | preset: today…this_year, custom; filter branch/warehouse |
| `/master` | GET | auth | bootstrap form: categories, units, customers, suppliers, warehouses, branches, paymentAccounts, accounts |
| `/master` | POST | sales/purchasing | buat customer (`kind:'customer'`) / supplier |
| `/products` | GET/POST | products.view / create | list: search, categoryId, status, type |
| `/products/[id]` | GET/PATCH/DELETE | view / update / delete | DELETE pada produk terpakai → deaktivasi (bukan hapus) |
| `/inventory/balances` | GET | inventory.view | on-hand, reserved, available, valuation |
| `/inventory/movements` | GET | inventory.view | immutable ledger; filter semua |
| `/inventory/adjustments` | GET/POST | view / operation | POST = post langsung + jurnal penyesuaian (Idempotency-Key) |
| `/inventory/transfers` | GET/POST | view / operation | transfer antar gudang atomik (paired OUT/IN) |
| `/sales/orders` | GET/POST | sales.view / order.create | SO draft + items |
| `/sales/orders/[id]` | POST | per aksi | `{action}`: confirm (reserve), deliver (DO+COGS), invoice (AR), cancel (release) |
| `/sales/invoices` | GET | sales.view | filter status/customer |
| `/sales/payments` | GET/POST | view / payment.create | allocation wajib == amount; Idempotency-Key |
| `/purchases/requests` | GET/POST/PUT | purchasing.* | PUT = submit approval (workflow engine) |
| `/purchases/orders` | GET/POST/PUT | purchasing.* | PUT `{action}`: confirm / receive (parsial per baris) / invoice |
| `/purchases/orders/[id]` | GET | purchasing.view | detail PO + items outstanding + GR + invoices |
| `/purchases/invoices` | GET | purchasing.view | filter `open=true` untuk yang siap dibayar |
| `/purchases/payments` | GET/POST | purchasing.* | allocation wajib == amount; Idempotency-Key |
| `/notifications` | GET/PUT | auth | inbox in-app; PUT `{id}` atau `{all:true}` tandai terbaca |
| `/users` | GET/POST/PATCH | users.manage | anggota tenant + role; PATCH menonaktif → sesi direvoke |
| `/sales/returns` | GET/POST | sales.view / invoice.post | retur penjualan: stok masuk @WAC + jurnal reversi AR (Idempotency-Key) |
| `/purchases/returns` | GET/POST | purchasing.view / invoice.post | retur pembelian: stok keluar + jurnal Dr AP (Idempotency-Key) |
| `/ai/chat` | GET/POST | ai.use + kill-switch tenant | assistant read-only: predefined tools ber-RBAC, log eksekusi + usage metering |
| `/ai/forecast` | GET | inventory.view | prediksi statistik stok: MA 90 hari, safety stock, estimasi stockout |
| `/finance/reports?report=` | GET | finance.view | trial-balance, pnl, balance-sheet, ar-aging, ap-aging, cash-flow |
| `/finance/journals` | GET/POST/PUT | finance.* | POST manual (wajib balance), PUT = reverse |
| `/approvals` | GET/POST | approvals.* | inbox + decide (multi-level, atomic) |
| `/auth/register` | POST | public | self-registration tenant baru + owner (provisioning otomatis: role, COA, mapping, gudang) |
| `/auth/switch-tenant` | POST | auth | ganti tenant aktif — user dengan membership di beberapa tenant (revoke token lama) |
| `/audit-logs` | GET | settings.view / finance.view / users.manage | audit trail dengan filter action, entity, search, rentang tanggal |
| `/imports` | POST | products.create / sales.order.create / purchasing.order.create | bulk import CSV: products, customers, suppliers (validasi per baris + ringkasan) |
| `/cron/maintenance` | POST | CRON_SECRET (Bearer) | pembersihan idempoten: sesi kedaluwarsa, idempotency key, reset token, subscription |
| `/documents/[id]/download` | GET | documents.view | unduh dokumen knowledge base |

## Idempotency

Endpoint transaksional (`/sales/payments`, `/purchases/payments`, `/inventory/adjustments`) menerima header `Idempotency-Key`. Replay mengembalikan hasil asli tanpa eksekusi ulang.

## Contoh: siklus penjualan penuh

```bash
# login (cookie jar)
curl -c cj -X POST .../api/v1/auth/login -H 'Content-Type: application/json' \
  -d '{"email":"owner@nusantara.co.id","password":"password123"}'

# 1. buat SO
curl -b cj -X POST .../api/v1/sales/orders -H 'Content-Type: application/json' \
  -d '{"customerId":"...","warehouseId":"...","paymentType":"CREDIT","items":[{"productId":"...","qty":10,"price":25000,"taxRatePercent":11}]}'
# 2. confirm → reservasi stok
curl -b cj -X POST .../api/v1/sales/orders/<id> -d '{"action":"confirm"}'
# 3. deliver → stok keluar + jurnal COGS
curl -b cj -X POST .../api/v1/sales/orders/<id> -d '{"action":"deliver","deliveryLines":[{"salesOrderItemId":"...","qty":10}]}'
# 4. invoice → jurnal AR/Revenue/PPN
curl -b cj -X POST .../api/v1/sales/orders/<id> -d '{"action":"invoice"}'
# 5. payment → jurnal kas + alokasi
curl -b cj -X POST .../api/v1/sales/payments -H 'Idempotency-Key: pay-001' \
  -d '{"customerId":"...","method":"BANK_TRANSFER","paymentAccountId":"...","amount":277500,"allocations":[{"invoiceId":"...","amount":277500}]}'
# 6. verifikasi
curl -b cj '.../api/v1/finance/reports?report=trial-balance'
```

Skrip lengkap: [`scripts/smoke-test.mjs`](../scripts/smoke-test.mjs) (96 asersi otomatis).

## Backlog API terdokumentasi

- Form retur per-baris di UI (butuh endpoint detail invoice; posting retur sudah bisa via API)
- Edit profil perusahaan (PUT /company)
- AI: narrative LLM penuh (set `AI_API_KEY`/`AI_BASE_URL`/`AI_MODEL`), dokumen intelligence OCR+RAG, agent dengan aksi tulis ber-approval
- Payment gateway nyata di belakang abstraction MANUAL (billing flow sudah berjalan)
