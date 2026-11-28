# ARCHITECTURE_ASSESSMENT.md — Orvanta Business (existing stack)

## Kekokohan terhadap PRD
| PRD butuh | Kondisi existing | Penilaian |
|---|---|---|
| Modular & integrated | Service layer per domain (`src/server/services/*`), shared domain core (journal, stock-ledger, numbering, doc-math) | ✅ fondasi pack industry cukup (reuse core + entitas baru) |
| API-first | REST `/api/v1` seragam + envelope + OpenAPI-ish docs (docs/API.md) | ✅; tambahkan OpenAPI spec generator (utang kecil) |
| Tenant-aware | tenantId semua tabel bisnis, context dari session, unique tenant-aware, test isolasi | ✅ kuat |
| Auditable | AuditLog + immutable journal/ledger + AIToolExecution | ✅ |
| Configurable workflow | ApprovalWorkflow/Step generik per documentType | 🟡 baru PR terpasang |
| AI grounded & governed | Tools ber-RBAC, tanpa SQL bebas, metering, kill-switch, human-in-the-loop | ✅ |
| Growth tanpa migrasi | SQLite→Postgres via Prisma; stateless app (scale-x) | ✅; tambah queue untuk background |
| Multi-company (baru untuk Orvanta) | 1 tenant=1 company | ⬜ butuh: companyId di tabel transaksi ATAU tenant-scoped company + report konsolidasi — **desain paling murah: naikkan `companyId` + `@default` + backfill** |
| Industry packs | Core reusable | ⬜ rekomendasi: pack = entitas + config per tenant, BUKAN fork modul |

## Utang arsitektur yang harus dibayar sebelum fitur besar
1. **Queue/background worker** (BullMQ+Redis sudah di compose) — wajib sebelum AI report async, email, import besar.
2. **prisma migrate** (bukan db push) — wajib sebelum prod multi-tenant nyata.
3. **Entitlement middleware** — satu guard `requireEntitlement('hr')` membaca plan tenant; sebelum jualan plan.
4. **Multi-currency & timezone** kolom konfigurasi — sebelum ekspansi internasional.
5. **Storage file abstrak** (S3-compatible) — sebelum OCR/upload file nyata.

## Skala & kinerja
- SQLite dev OK; Postgres prod: tambahkan row-locking `FOR UPDATE` pada hot-path stok (ADR-002) + `prisma migrate`.
- Indeks sudah tenant-first; monitoring (pg stat / slow query) 🔵 belum.
- Rate limit in-memory → Redis saat multi-replica (sudah dicatat).
