<div align="center">

# Orvanta Business

**One Platform. Complete Business Control. Intelligent Decisions.**

Enterprise Business Management ERP SaaS — ERP, CRM, Inventory, Finance, HR, AI Intelligence.

[![CI](https://github.com/eka0789/orvanta-business/actions/workflows/ci.yml/badge.svg)](https://github.com/eka0789/orvanta-business/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-15-black?logo=next.js)
![Prisma](https://img.shields.io/badge/Prisma-ORM-2D3748?logo=prisma)
![Tests](https://img.shields.io/badge/tests-63%20passed-22C55E)
![Status](https://img.shields.io/badge/status-pilot%20ready-F59E0B)

</div>

---

## Tentang

**Orvanta Business** adalah platform manajemen bisnis terintegrasi untuk pasar Indonesia dan internasional — dari manajemen stok multi-gudang, siklus penjualan & pembelian penuh, akuntansi *double-entry*, hingga **AI Business Assistant** yang menjawab pertanyaan bisnis langsung dari data transaksi Anda.

> Laporan kesesuaian PRD, arsitektur, dan kesiapan produksi tersedia di [`docs/`](docs).

## ✨ Modul

| Domain | Kemampuan |
|---|---|
| 🛒 **Sales** | Quotation → Sales Order → Delivery → Invoice → Payment → Retur — semua dengan jurnal otomatis |
| 🚚 **Purchasing** | Purchase Request (approval multi-level) → PO → Goods Receipt → Supplier Invoice → Payment |
| 📦 **Inventory** | Ledger immutable, WAC valuation, reservation, transfer antar gudang, stock opname, reorder point, dead stock |
| 💰 **Finance** | Double-entry wajib balance, AR/AP aging, bank reconciliation, fixed assets + depresiasi, expense, budget, closing periode, laporan lengkap |
| 👥 **CRM** | Leads & pipeline, customer database, CLV, follow-up |
| 👷 **HR & Payroll** | Karyawan, absensi, cuti, lembur → payroll dengan jurnal otomatis |
| 🤖 **AI Intelligence** | Assistant (10 tools ber-RBAC), forecast stok statistik, report generator, RAG knowledge base, write-agent ber-approval |
| 🏢 **SaaS Platform** | Multi-tenant, 4 plan + entitlement enforcement, billing, platform console |
| ⚙️ **Platform** | Multi-company + konsolidasi, self-registration & switch-tenant, audit log viewer, bulk import CSV, MFA TOTP, cron maintenance, Excel export |

## 📸 Tampilan Aplikasi

<div align="center">

**Executive Dashboard** — KPI, tren pendapatan, performa cabang, stok menipis

<img src="docs/screenshots/02-dashboard.png" width="860" alt="Dashboard Eksekutif"/>

</div>

| Sales Orders | Sales Invoices |
|---|---|
| <img src="docs/screenshots/03-sales-orders.png" width="420" alt="Sales Orders"/> | <img src="docs/screenshots/04-sales-invoices.png" width="420" alt="Sales Invoices"/> |

| Stock Balances | Financial Reports |
|---|---|
| <img src="docs/screenshots/05-inventory.png" width="420" alt="Stock Balances"/> | <img src="docs/screenshots/06-finance-reports.png" width="420" alt="Financial Reports"/> |

| AI Assistant — menjawab dari data aktual | Forecast Stok (statistik 90 hari) |
|---|---|
| <img src="docs/screenshots/10-ai-assistant.png" width="420" alt="AI Assistant"/> | <img src="docs/screenshots/11-forecast.png" width="420" alt="Forecast Stok"/> |

| Bank Reconciliation | Fixed Assets & Depresiasi |
|---|---|
| <img src="docs/screenshots/07-bank-reconciliation.png" width="420" alt="Bank Reconciliation"/> | <img src="docs/screenshots/08-fixed-assets.png" width="420" alt="Fixed Assets"/> |

| HR Payroll | Billing & Langganan |
|---|---|
| <img src="docs/screenshots/09-hr-payroll.png" width="420" alt="HR Payroll"/> | <img src="docs/screenshots/13-billing.png" width="420" alt="Billing"/> |

<details>
<summary>Lebih banyak tangkapan layar</summary>

| Halaman Login | Leads Pipeline |
|---|---|
| <img src="docs/screenshots/01-login.png" width="420" alt="Login"/> | <img src="docs/screenshots/12-leads.png" width="420" alt="Leads Pipeline"/> |

</details>

## 🏗️ Arsitektur

Modular monolith **API-first** dengan pemisahan tegas transport ↔ business logic:

```
Next.js 15 (React 19 + TypeScript strict)
├── Frontend — App Router, Tailwind v4, TanStack Query, Recharts
├── API — /api/v1 (envelope seragam, idempotency-key, rate limit)
├── Services — journal, stock-ledger, sales, purchasing, HR, AI, billing
└── Data — Prisma ORM · SQLite (dev) · PostgreSQL (prod) · 92+ model
```

Prinsip: **satu sumber data**, tenant-aware di setiap query, uang selalu `Decimal`, jurnal & stock ledger **immutable** (koreksi hanya via reversal), AI tanpa akses SQL bebas.

## 🚀 Menjalankan

```bash
git clone https://github.com/eka0789/orvanta-business.git
cd orvanta-business
npm install                # termasuk prisma generate
npm run db:push            # siapkan database (SQLite)
npm run db:seed            # data demo realistis: 40 SO / 6 bulan, konsisten
npm run dev                # http://localhost:3000
```

**Akun demo** (password: `password123`):

| Akun | Peran |
|---|---|
| `owner@nusantara.co.id` | Company Owner — akses penuh |
| `finance@nusantara.co.id` | Finance Manager |
| `sales@nusantara.co.id` | Sales Manager |
| `purchasing@nusantara.co.id` | Purchasing Manager |
| `gudang@nusantara.co.id` | Warehouse Manager |
| `hr@nusantara.co.id` | HR Manager |
| `gm@nusantara.co.id` / `direktur@` / `auditor@` | GM / Director / Auditor |

## 🧪 Kualitas & Testing

```bash
npm test              # 42 vitest: integritas bisnis, isolasi tenant, AI eval, prompt-injection
npm run test:live     # smoke E2E ~46 asersi terhadap server berjalan
npm run build         # production build
node scripts/load-test.mjs http://localhost:3000   # uji beban p95
```

Yang diuji otomatis: jurnal selalu *debit = kredit*, stock ledger = saldo, isolasi lintas-tenant, anti overpayment/over-delivery/over-return, payroll & depresiasi idempoten, routing intent AI, pertahanan prompt-injection.

## 🐳 Deployment Produksi

```bash
cp .env.example .env   # isi AUTH_SECRET & POSTGRES_PASSWORD
docker compose up -d --build
docker compose exec app npx prisma migrate deploy
```

Menyediakan: `app` (standalone), `postgres:16`, `redis:7`, `nginx` (rate-limit login), **backup harian otomatis** (retensi 14 hari), health check, CI/CD GitHub Actions.

## 📚 Dokumentasi

| Dokumen | Isi |
|---|---|
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Arsitektur sistem, ADR, isolasi tenant |
| [`docs/PRD_CONFORMANCE.md`](docs/PRD_CONFORMANCE.md) | Kesesuaian FR-001→FR-015 terhadap PRD v1.0 |
| [`docs/ERD.md`](docs/ERD.md) · [`docs/RBAC_MATRIX.md`](docs/RBAC_MATRIX.md) | Diagram data & matriks izin |
| [`docs/API.md`](docs/API.md) | Kontrak REST `/api/v1` |
| [`docs/PRODUCTION_READINESS.md`](docs/PRODUCTION_READINESS.md) | Status rilis + syarat pilot |
| [`docs/DEVELOPMENT_ROADMAP.md`](docs/DEVELOPMENT_ROADMAP.md) · [`docs/TECHNICAL_DEBT.md`](docs/TECHNICAL_DEBT.md) · [`docs/RISK_REGISTER.md`](docs/RISK_REGISTER.md) | Rencana, utang teknik, risiko |

## 🗺️ Roadmap

Sprint A–I PRD v1.0 **tuntas** (lihat [`docs/PROGRESS_REPORT.md`](docs/PROGRESS_REPORT.md)). Selanjutnya: OCR dokumen, payment gateway nyata, Industry Pack B–F (Retail/POS, F&B, Manufaktur, Services, Konstruksi), queue background, monitoring/alerting.

## 🔒 Keamanan

Isolasi tenant berlapis + RBAC backend (menu UI hanya kosmetik), sesi httpOnly + MFA TOTP, rate limiting, audit log append-only, idempotency, security headers. Rahasia hanya via environment variable — tidak pernah masuk repo.

---

<div align="center">
<sub>© 2026 Orvanta Business — proprietary. Laporan kesesuaian & readiness: <a href="docs/PRODUCTION_READINESS.md">PRODUCTION_READINESS.md</a></sub>
</div>
