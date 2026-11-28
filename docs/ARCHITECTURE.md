# BusinessOS AI — System Architecture

> One Platform. Complete Business Control. Intelligent Decisions.

## 1. Architecture Decision Records

### ADR-001: Stack — Next.js Full-Stack (TypeScript)

- **Konteks**: Master prompt merekomendasikan Laravel API + Next.js frontend. Environment development tidak memiliki PHP/Composer terinstal; Node.js 26 tersedia. Keputusan disetujui pemilik produk (sesi 2026-11-28).
- **Keputusan**: Next.js 15 App Router sebagai full-stack framework — frontend (React 19) dan backend (Route Handlers sebagai REST API `/api/v1/*`) dalam satu codebase TypeScript.
- **Konsekuensi**:
  - Business logic **tidak** ditulis di route handlers; route handler hanya transport layer (auth → validate → service call → format response). Semua logika bisnis ada di `src/server/services/*` sehingga portable jika nanti dipisah ke backend lain.
  - Modular monolith tetap dipertahankan secara konsep: setiap domain (sales, purchasing, inventory, accounting, hr, ai) punya folder service sendiri dengan kontrak jelas.
- **Alternatif ditolak**: instalasi PHP di Windows (berisiko, lambat); Laravel via Docker (dev loop lambat, resource besar).

### ADR-002: Database — Prisma ORM + SQLite (dev) / PostgreSQL (prod)

- **Keputusan**: Prisma sebagai ORM dengan schema tunggal. Development memakai SQLite (zero-setup); produksi memakai PostgreSQL via `DATABASE_URL` (docker-compose disediakan).
- **Aturan portabilitas**: **tidak menggunakan enum Prisma** (tidak didukung SQLite) — semua status/kode memakai `String` + validasi Zod + konstanta TypeScript terpusat di `src/server/domain/enums.ts`. Uang memakai `Decimal` (bukan Float).
- **Konkurensi**: SQLite single-writer cocok untuk dev. Di PostgreSQL, operasi stok & jurnal memakai transaksi Prisma interaktif; pada migrasi produksi ditambahkan `SELECT ... FOR UPDATE` (row locking) via raw query untuk hot-path stock balance.

### ADR-003: Money & Decimal

- Semua nilai uang: `Decimal(18,4)` di level satuan, `Decimal(18,2)` untuk total. Perhitungan di backend memakai library `decimal.js` yang disediakan Prisma (`Prisma.Decimal`). Frontend menerima string decimal, memformat di display layer. **Dilarang** menghitung uang dengan JS float di mana pun.

### ADR-004: Immutable Ledger

- `stock_movements` dan `journal_lines` adalah append-only. Koreksi = reversal + dokumen baru. API tidak menyediakan endpoint UPDATE/DELETE untuk kedua tabel ini.

### ADR-005: AI Provider Abstraction

- AI dipanggil melalui `AIP provider` interface (`src/server/ai/provider.ts`) dengan implementasi OpenAI-compatible. Tenant bisa menonaktifkan AI per fitur. AI hanya boleh memanggil predefined tools dengan validasi tenant+permission. (Fase 5 — struktur disiapkan sejak Phase 1.)

## 2. High-Level System Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                        Browser (SPA)                        │
│   Next.js App Router — React 19, TanStack Query, Tailwind   │
└──────────────────────────┬──────────────────────────────────┘
                           │ HTTPS (httpOnly session cookie)
┌──────────────────────────▼──────────────────────────────────┐
│                Next.js Server (Node runtime)                │
│  ┌────────────────┐  ┌──────────────────────────────────┐   │
│  │ middleware.ts  │  │  Route Handlers /api/v1/*        │   │
│  │ auth guard,    │  │  (transport only: auth, zod      │   │
│  │ rate limit,    │  │  validate, call service)         │   │
│  │ tenant resolve │  └──────────────┬───────────────────┘   │
│  └────────────────┘                 │                       │
│  ┌─────────────────────────────────▼──────────────────────┐ │
│  │            Service Layer (modular monolith)             │ │
│  │  auth · tenancy · rbac · products · inventory · sales  │ │
│  │  purchasing · accounting · crm · hr · workflow · ai    │ │
│  │  reporting · subscription · notifications              │ │
│  └─────────────────────────────────┬──────────────────────┘ │
│  ┌─────────────────────────────────▼──────────────────────┐ │
│  │  Domain core: DocumentNumberService, JournalService,   │ │
│  │  StockLedgerService, ValuationService, ApprovalEngine  │ │
│  └─────────────────────────────────┬──────────────────────┘ │
└─────────────────────────────────────┼───────────────────────┘
                       ┌──────────────▼───────────────┐
                       │  Prisma ORM                  │
                       │  SQLite (dev) / PG (prod)    │
                       └──────────────────────────────┘
```

## 3. Multi-Tenant Isolation Strategy

Model: **shared database, discriminator kolom `tenantId`** (kolom `companyId` = sub-entity dari tenant; pada versi ini 1 tenant = 1 company, struktur disiapkan untuk 1 tenant = N companies).

Pertahanan berlapis (defense in depth):

1. **Session-bound tenant**: tenant context diambil dari session token server-side (`session.tenantId`), **bukan** dari header/query/body frontend.
2. **Tenant-scoped service**: setiap service menerima `ctx: TenantContext { tenantId, userId, role, permissions, branchIds }` dan selalu menambahkan `where: { tenantId: ctx.tenantId }`. Helper `prismaForTenant` menandai query lintas tenant di review.
3. **Unique constraints tenant-aware**: contoh `@@unique([tenantId, code])` pada products, accounts, customers, dsb.
4. **Composite-key fetch**: setiap `get by id` selalu `where: { id, tenantId }` → IDOR terblokir di query, bukan di UI.
5. **Integration test cross-tenant**: suite otomatis membuktikan tenant A tidak bisa read/update/delete/hijaukan data tenant B (lihat `tests/tenant-isolation.test.ts`).

Platform administration (Super Admin platform) mengelola tenant/subscription lewat tabel `tenants`/`subscriptions` **tanpa** masuk ke data bisnis tenant.

## 4. Authentication & RBAC

- **Auth**: email+password, hash `bcryptjs` (cost 10). Session = JWT signed `jose` (HS256, secret server-only) dalam cookie `httpOnly, sameSite=lax, secure(prod)`, TTL 8 jam sliding. Tabel `user_sessions` untuk device management & revoke.
- **RBAC**: model `Role` (per tenant, sistem + custom) → `RolePermission` (module + action) → `UserRole`. Permission dicek di **backend** via `requirePermission(ctx, 'sales.invoice.create')`. Frontend menu hanya *cosmetic* (semakan `can()`), bukan lapisan keamanan.
- **Scoping tambahan**: `branchIds` pada user → membatasi data per cabang (warehouse selalu di bawah branch).

Permission format: `module.entity.action` dengan action ∈ {view, create, update, delete, approve, export}.

## 5. API Architecture

- Basis: `/api/v1/*`, JSON, format respons seragam:

```jsonc
// sukses
{ "ok": true, "data": { ... } }
// list
{ "ok": true, "data": { "items": [...], "pagination": { "page": 1, "pageSize": 25, "total": 130 } } }
// error
{ "ok": false, "error": { "code": "VALIDATION_ERROR", "message": "...", "details": [...] } }
```

- Kode error standar: `VALIDATION_ERROR` (422), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `CONFLICT` (409), `BUSINESS_RULE` (422), `RATE_LIMITED` (429), `INTERNAL` (500).
- Idempotency: endpoint transaksional (payment, goods receipt, journal post) menerima header `Idempotency-Key`; disimpan di tabel `idempotency_keys` (tenant-scoped) — replay mengembalikan hasil asli tanpa mengeksekusi ulang.
- Validasi: Zod schema per endpoint di `src/server/validators/*`.
- Dokumentasi: dokumen ini + daftar endpoint per modul di `docs/API.md`.

## 6. Domain Workflows (end-to-end)

### Sales
```
Quotation (opsional) → Sales Order (confirm: reserve stock) 
→ Delivery Order (validate ≤ outstanding, deduct stock, COGS journal) 
→ Sales Invoice (AR journal: Dr AR, Cr Revenue, Cr Tax Payable) 
→ Customer Payment (Dr Cash/Bank, Cr AR; validasi ≤ outstanding)
→ Sales Return (reversal terkendali: Dr Revenue, Cr AR/Areturn; Cr Inventory, Dr COGS)
```

### Purchasing
```
Purchase Request → Approval → Purchase Order 
→ Goods Receipt (increase stock @ PO price → weighted average revaluation) 
→ Supplier Invoice (AP journal: Dr Inventory/Expense, Dr Tax In, Cr AP) 
→ Supplier Payment (Dr AP, Cr Cash/Bank; validasi ≤ outstanding)
```

### Inventory
- Setiap qty change → `stock_movements` (immutable) + update `stock_balances` dalam SATU transaksi DB.
- `stock_balances`: qtyOnHand, qtyReserved, qtyAvailable (computed), avgCost.
- Valuasi: **Weighted Average** (default) — dihitung per receipt; FIFO disiapkan via konfigurasi tenant.
- Transfer antar gudang: 2 movement berpasangan (OUT src, IN dst) satu transaksi; in-transit untuk transfer antar-cabang.

### Accounting
- Double-entry wajib balance (CHECK di level service + test). Journal diposting otomatis dari setiap dokumen bisnis via `JournalService.postDocument()` dengan mapping per tenant (`account_mappings`).
- `fiscal_periods` dengan status OPEN/CLOSED; posting ke period CLOSED ditolak.

## 7. AI Architecture (Phase 5 — fondasi disiapkan)

```
User chat → /api/v1/ai/chat → ConversationService
  → Provider (OpenAI-compatible abstraction)
  → Tool registry (predefined, schema Zod, tenant+permission validated):
      get_revenue, get_profit, get_top_products, get_stock_value,
      get_ar_ap_summary, list_branch_performance, ...
  → Tools query DB sebagai user tersebut (RBAC tetap berlaku)
  → LLM menyusun jawaban + sitasi periode; tidak pernah diberi akses SQL bebas
Forecast: perhitungan statistik (moving average, safety stock) di backend,
LLM hanya menjelaskan hasil angka.
```

Governance: `ai_usage_records` (token+biaya), rate limit per tenant, `ai_tool_executions` log audit, kill-switch per tenant/fitur.

## 8. Deployment Architecture

- **Dev**: `npm run dev` + SQLite (`prisma/dev.db`), seed demo.
- **Prod**: Docker Compose — `app` (Next.js standalone), `postgres:16`, `redis:7` (cache/rate-limit), `nginx` (TLS reverse proxy), volume persisten, health checks, backup script `pg_dump` terjadwal.ENV terpisah: `.env.example` per environment; secret tidak masuk repo.
- CI: lint + typecheck + test + build (lihat `.github/workflows/ci.yml`).

## 9. Struktur Direktori

```
businessos-ai/
├─ prisma/
│  ├─ schema.prisma
│  └─ seed.ts                # demo tenant realistis (IDR)
├─ src/
│  ├─ app/                   # Next.js App Router (UI + /api/v1)
│  ├─ server/
│  │  ├─ auth/               # session, password, rbac checks
│  │  ├─ services/           # business logic per modul
│  │  ├─ domain/             # enums, document numbering, constants
│  │  ├─ validators/         # zod schemas
│  │  └─ db.ts               # prisma client singleton
│  ├─ components/            # design system + feature components
│  ├─ lib/                   # api client, format rupiah, hooks
│  └─ middleware.ts          # auth guard + rate limit + security headers
├─ tests/                    # vitest: integrity + isolation
└─ docs/                     # arsitektur, ERD, RBAC, roadmap, deploy
```
