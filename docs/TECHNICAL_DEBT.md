# TECHNICAL_DEBT.md — Orvanta Business (audit Phase 0)

## Utang teknik aktif (prioritas bayar)
| # | Utang | Dampak | Usulan pelunasan |
|---|---|---|---|
| 1 | `prisma db push` alih-alih `prisma migrate` | Tanpa jejak migrasi → berisiko untuk prod multi-tenant | `prisma migrate dev` baseline + CI `migrate deploy` |
| 2 | Rate limit in-memory per proses | Tidak efektif multi-replica | Pindah ke Redis (redis sudah di compose) |
| 3 | AI/report sinkron di request HTTP | Latensi + timeout untuk data besar | Queue BullMQ (redis) untuk AI/exports |
| 4 | Lookup PO via list (halaman PO detail sudah pakai GET-by-id ✅; **form retur per-baris** masih menunggu `GET /sales/invoices/[id]`) | UX retur di UI terbatas | Tambah endpoint detail invoice |
| 5 | Entitlement plan tidak di-enforce per request | Plan jualan belum bisa dipertanggungjawabkan | Middleware entitlement per fitur |
| 6 | Credit limit customer tidak di-enforce saat SO | Risiko kredit | Validasi di sales service + settings per tenant |
| 7 | Harga serialisasi Decimal → string di semua API | Kontrak API stabil, tapi butuh disiplin format klien | Sudah konsisten; dokumentasikan kontrak |
| 8 | departments/cost center sebagai string bebas | Reporting per departemen lemah | Entitas Department/CostCenter + relasi |
| 9 | Tanpa OpenAPI spec machine-readable | Integrator perlu baca docs manual | Generate OpenAPI dari zod schemas |
| 10 | Test E2E hanya smoke-level (bukan Playwright UI flow penuh) | Regresi UI tak tertangkap otomatis | Tambah Playwright untuk 5 alur kunci |
| 11 | `idempotencyKeys` tanpa pembersihan berkala | Tumbuh pelan | Scheduled cleanup |
| 12 | `UserSession` menumpuk (expired rows) | Tumbuh pelan | Cleanup terjadwal |

## Keputusan yang sudah dibenarkan (bukan utang)
- Tidak ada enum Prisma & tanpa `@db.Decimal` (portabilitas SQLite→PG) — dikompensasi konstanta + Zod (ADR-002).
- Status invoice `PAID` saat outstanding ≤ 0 via retur (bukan status terpisah) — semantik settled terdokumentasi.
- `bcryptjs` (bukan native bcrypt) — cukup untuk skala saat ini.

## Area yang TIDAK adalah utang
- Service layer monolith dalam satu app Next.js — sesuai keputusan ADR-001; pemisahan backend hanya jika skala menuntut.
- CSV-only export — fitur, bukan utang (Excel/PDF di backlog produk).
