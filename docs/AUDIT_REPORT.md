# AUDIT_REPORT.md — Phase 0 (Orvanta Business)

Repo tidak kosong: implementasi ERP SaaS 4 ronde pengembangan ("BusinessOS AI"). Stack existing **dipertahankan** sesuai instruksi PRD (Next.js 15 App Router full-stack TypeScript, Prisma + SQLite dev/PostgreSQL prod, Tailwind v4, TanStack Query, Vitest).

## Kondisi repo saat audit
| Aspek | Temuan |
|---|---|
| Frontend+Backend | Next.js 15 App Router, React 19, TS strict — 0 error tsc |
| Database/ORM | Prisma 6; SQLite dev (77 model), PostgreSQL prod via compose |
| Auth | JWT httpOnly + bcrypt + RBAC 50 permission/15 role, 100 guard di API |
| Migrasi | `prisma db push` (dev) — **prod sebaiknya pindah `prisma migrate`** (tech debt) |
| Modul bisnis | Sales, Purchasing, Inventory, Finance double-entry, Bank recon, Fixed assets, HR/Payroll, Returns, Documents/RAG, AI (chat/forecast/write-agents), SaaS billing + platform console |
| API | 38 route files `/api/v1/*`, envelope seragam, idempotency-key, rate limit |
| UI | 36 halaman, design system v2 (toast/confirm/skeleton/pagination/statusLabel), dark mode |
| Test | Vitest 36/36 (integritas, isolasi tenant, retur, AI, payroll, depresiasi, recon, RAG) + smoke E2E 35+ asersi idempoten di build produksi |
| Deployment | Dockerfile standalone, compose (app/pg/redis/nginx/backup harian), GitHub Actions CI, nginx rate-limit login |
| Kesesuaian PRD | Lihat `PRD_CONFORMANCE.md` (matriks FR-001..FR-015) |

## Temuan penting
1. **Kekuatan**: integritas keuangan & stok (double-entry wajib balance, ledger immutable, anti stok negatif, anti overpayment/over-delivery/over-return — semuanya tertulis di test); isolasi tenant berlapis; AI read-only ber-RBAC dengan human-in-the-loop; idempotency.
2. **Celah arsitektur vs PRD**: 1 tenant = 1 company (PRD minta multi-company + konsolidasi); tidak ada queue/background worker (AI/report masih sinkron); entitlement plan belum di-enforce per request; 1 company tanpa cost center/department entity.
3. **Celah fitur terbesar**: industry packs (§6) belum ada; project management (FR-011) belum; quotation/lead; attendance/leave; MFA/SSO/password-reset.
4. **Utang proses**: belum ada load test, monitoring/alerting produksi, review kepatuhan profesional.

## Rekomendasi segera (pra-pengembangan lanjutan)
1. Pindah ke `prisma migrate` untuk jejak migrasi produksi.
2. Aktifkan rebranding Orvanta (murni kopi: shell, login, metadata) — keputusan pemilik produk.
3. Tetapkan pilot target: segmen trading/distribution small–medium (pack A paling dekat).
