# Orvanta Business

> **One Platform. Complete Business Control. Intelligent Decisions.**

ERP SaaS multi-tenant dengan business logic terintegrasi: Sales → Stock Reservation → Delivery → Invoice → Payment → **Accounting Journal**, dan Purchase Request → Approval → PO → Goods Receipt → Supplier Invoice → Payment — semuanya dengan double-entry accounting dan immutable stock ledger.

## Stack

| Layer | Teknologi |
|---|---|
| Frontend | Next.js 15 (App Router), React 19, TypeScript strict, Tailwind v4, TanStack Query, Recharts |
| Backend | Next.js Route Handlers (`/api/v1/*`) + **service layer terpisah** (`src/server/services`) — portable |
| Database | SQLite (dev) / PostgreSQL (prod) via Prisma ORM |
| Auth | Session JWT (jose, httpOnly cookie) + bcrypt, RBAC per tenant |
| Dokumentasi lengkap | [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) · [`docs/ERD.md`](docs/ERD.md) · [`docs/RBAC_MATRIX.md`](docs/RBAC_MATRIX.md) · [`docs/API.md`](docs/API.md) · [`docs/ROADMAP.md`](docs/ROADMAP.md) |

## Menjalankan (Development)

```bash
npm install              # termasuk prisma generate (postinstall)
npm run db:push          # buat schema di SQLite
npm run db:seed          # demo tenant PT Nusantara Distribusi Indonesia
npm run dev              # http://localhost:3000
```

### Akun demo (password semua: `password123`)

| Email | Role |
|---|---|
| owner@nusantara.co.id | Company Owner (semua akses) |
| finance@nusantara.co.id | Finance Manager |
| sales@nusantara.co.id | Sales Manager |
| purchasing@nusantara.co.id | Purchasing Manager |
| gudang@nusantara.co.id | Warehouse Manager |
| gm@nusantara.co.id | General Manager |
| auditor@nusantara.co.id | Auditor (read-only) |

Demo berisi 3 cabang, 3 gudang, 50+ produk, 20 pelanggan, 10 supplier, ±14 siklus penjualan & 4 siklus pembelian lengkap dengan jurnal — semua konsisten by construction (seed memakai service yang sama dengan produksi).

## Test

```bash
npm test           # vitest: 22 test integritas bisnis + isolasi tenant (SQLite terpisah)
npm run test:live  # smoke test E2E terhadap server berjalan (npm run dev dulu)
npm run lint
npm run build      # production build
```

## Deployment (Production)

```bash
cp .env.example .env   # isi AUTH_SECRET + POSTGRES_PASSWORD
docker compose up -d --build
docker compose exec app npx prisma db push   # inisialisasi schema PostgreSQL
```

Compose menyediakan: `app` (Next.js standalone), `postgres:16`, `redis:7`, `nginx` (reverse proxy + rate limit login), dan sidecar `backup` (pg_dump harian, retensi 14 hari).

## Prinsip Integritas (tidak dapat dikompromikan)

1. **Double-entry wajib balance** — jurnal unbalanced ditolak di service layer; trial balance diverifikasi di test.
2. **Jurnal & stock ledger immutable** — koreksi hanya via reversal / adjustment baru.
3. **Uang selalu Decimal** — tidak ada float aritmetika uang.
4. **Tenant isolation berlapis** — tenant context dari session (bukan input frontend), semua query ber-scoping `tenantId`, unique constraint tenant-aware, test cross-tenant.
5. **Idempotency** — endpoint transaksional menerima `Idempotency-Key`.
6. **RBAC di backend** — permission dicek di setiap route handler; menu UI hanya kosmetik.
