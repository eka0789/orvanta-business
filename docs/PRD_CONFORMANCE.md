# Orvanta Business — PRD Conformance Audit (Phase 0)

> Audit kesesuaian implementasi existing (codebase "BusinessOS AI", Next.js 15 full-stack) terhadap **ORVANTA BUSINESS PRD v1.0**.
> Tanggal: 2026-11-28 · Metode: pemeriksaan kode, schema (77 model), endpoint (38 route files, 100 guard permission), test suite (4 file, 36 test), dan verifikasi GUI/live terhadap build produksi.
> Prinsip audit sesuai PRD: mengikuti stack existing, tidak menghapus fitur yang bekerja, tidak mengklaim tanpa bukti.

## Legenda status
- ✅ FULL — diimplementasi + teruji (test atau verifikasi live)
- 🟡 PARTIAL — inti ada, sebagian sub-fitur belum
- ⬜ NOT — belum diimplementasikan
- 🔵 NFR/PROCESS — butuh pekerjaan non-koding (load test, legal review, dsb.)

## Ringkasan eksekutif

| Domain PRD | Kesesuaian |
|---|---|
| FR-002 Multi-tenancy · FR-008 Finance · FR-012 Workflow (PR) · FR-014 AI core · FR-015 SaaS core · NFR-005 Reliability | **Kuat** (✅ dengan celah kecil) |
| FR-004 Product · FR-005 Sales · FR-006 Procurement · FR-007 Inventory · FR-013 Reporting | **Mayoritas terpenuhi** (🟡 daftar gap di bawah) |
| FR-001 Identity · FR-003 Company · FR-009 CRM · FR-010 HR · FR-015 entitlemen enforcement | **Setengah** (🟡) |
| FR-011 Project & Service · §6 Industry Packs (A–F) | **Belum** (⬜) |
| NFR-002 Load testing · NFR-003 Monitoring/alerting · Phase 4 packs · SSO/MFA | **Belum divalidasi / belum ada** |

Kode: 77 model data, 38 endpoint group (`/api/v1/*`), 36 halaman UI, 15 role sistem, 50 permission key, 100 titik guard `requirePermission`, 36 vitest hijau, 35+ asersi smoke E2E idempoten di build produksi.

## Matriks kesesuaian Functional Requirements

### FR-001 Identity & Authentication — 🟡 PARTIAL
| Sub | Status | Bukti/catatan |
|---|---|---|
| Login/logout | ✅ | JWT httpOnly + revoke sesi; smoke test |
| Session & device management | 🟡 | `UserSession` (ip, device, revoke, revoke-all) ada; **UI daftar sesi per user belum** |
| User invitation | ✅ | `POST /users` + role assignment |
| Account suspension | ✅ | `PATCH /users` nonaktif → revoke semua sesi; tenant suspend dari platform console |
| Login history | 🟡 | `AuditLog` LOGIN/LOGIN_FAILED tercatat; **tampilan riwayat belum** |
| Password policy | 🟡 | min 8 saat invite; **belum ada policy kompleksitas/rotasi** |
| Password reset / Email verification | ⬜ | belum (butuh mailer) |
| MFA | ⬜ | belum |
| SSO (opsional) | ⬜ | belum |
| User registration (where enabled) | ⬜ | tenant onboarding via platform; self-signup belum |
| Security notifications | 🟡 | in-app notification framework ada; email/push belum |

### FR-002 Multi-Tenancy — ✅ kuat, 🟡 1 gap
- Tenant, branches, warehouses, users, subscription, AI usage: ✅ penuh + **test isolasi lintas tenant hijau** (stok, jurnal, mapping, saldo).
- **Multiple companies per tenant: ⬜** — struktur siap (`Company` per tenant unik) tapi belum multi-perusahaan + konsolidasi.
- Tenant AI quota: 🟡 metering ada; **enforcement kuota per pemakaian belum diblokir** (kill-switch per tenant ✅).
- Tenant-specific integrations: ⬜.

### FR-003 Company Management — 🟡 PARTIAL
Profile/legal/tax/address ✅ (Settings), currency default IDR ✅ (multi-currency ⬜), fiscal periods ✅, branches ✅, **logo ⬜, timezone ⬜, departments sebagai entitas ⬜ (string pada Employee), cost centers ⬜, company policies ⬜**.

### FR-004 Product Management — 🟡 PARTIAL
Products/services/categories/units+konversi/SKU/barcode/pricing ✅ · price lists ✅ (model `ProductPrice` + priceList; UI ⬜) · **brands ⬜, variants ⬜, bundles ⬜, product images ⬜, import ⬜ (export CSV ✅)**.

### FR-005 Sales Management — 🟡 PARTIAL
SO→reservation→DO→Invoice→Payment→jurnal + retur + diskon + pajak + payment allocation ✅ (smoke E2E) · **Leads ⬜, Quotations ⬜, Sales commissions ⬜** · **Customer credit limit: field ✅ tapi belum di-enforce saat pembuatan SO ⬜** · Sales performance ✅ (dashboard).

### FR-006 Procurement — 🟡/✅ MOSTLY
Supplier/PR/approval/PO/GR/SI/retur/payment ✅ end-to-end (GUI terverifikasi) · **Purchase quotations ⬜, supplier performance scoring ⬜, procurement analytics 🟡**.

### FR-007 Inventory Management — 🟡/✅ MOSTLY
Balances/ledger immutable/reservation/adjustment/transfer/multi-warehouse/reorder/valuation WAC/aging/forecast ✅ (test + GUI) · **Stock opname sebagai dokumen ⬜ (hanya adjustment)** · **Batch/serial ⬜, expiry ⬜** · FIFO: konfigurasi ada, implementasi WAC saja 🟡.

### FR-008 Finance & Accounting — ✅ kuat
COA/GL/jurnal double-entry (wajib balance, atomic, reversal)/AR/AP/cash & bank/**bank reconciliation**/fixed assets+depresiasi/periods+kontrol closing/tax config/financial statements (TB, P&L, Neraca, arus kas, aging) ✅ semua teruji · **Expenses sebagai dokumen ⬜ (via jurnal manual), Budgeting ⬜, Period closing UI ⬜ (kontrol posting ✅)**.

### FR-009 CRM — 🟡 PARTIAL
Customer database ✅, customer history ✅ (transaksi), follow-up ✅ (Task + AI proposal), top-customer analytics ✅ · **Leads ⬜, contacts (multi-kontak) ⬜, pipeline ⬜, segmentation ⬜, CLV ⬜, activity timeline ⬜**.

### FR-010 HR & Payroll — 🟡 PARTIAL
Employee/payroll/salary components configurable/payslip ✅ (teruji jurnal) · positions/departements sebagai teks 🟡 · **Attendance ⬜, shift ⬜, leave ⬜, overtime ⬜, payroll approval workflow ⬜ (posting langsung gated hr.manage)**.

### FR-011 Project & Service Management — ⬜ NOT
Belum ada (hanya service items sebagai produk + model Task dasar).

### FR-012 Workflow & Approval — 🟡 PARTIAL
Engine configurable (role+amount+multi-level, atomik) ✅ dan berjalan untuk **Purchase Request** ✅ · docType lain (PO, discount, expense, stock adj, transfer, supplier payment, payroll, journal adj) — engine generik tapi **belum dipasang ke dokumen tsb ⬜** · aturan branch/department/hierarchy ⬜.

### FR-013 Reporting & Analytics — 🟡 PARTIAL
Executive dashboard (real aggregates, filter periode+cabang) ✅, sales/purchase/inventory/financial/AR/AP/cash-flow/branch comparison ✅, customer ✅ (top + aging), supplier 🟡, HR 🟡 (riwayat payroll), **custom report builder ⬜, PDF ⬜, Excel (xlsx) ⬜, CSV ✅**.

### FR-014 AI Intelligence — 🟡/✅ MOSTLY
Assistant (10 read-tools ber-RBAC, log eksekusi, metering, kill-switch) ✅ · Inventory predictor ✅ (statistik 90 hari) · Financial analyst 🟡 (P&L tool; anomaly detection ⬜) · Knowledge base/RAG ✅ (TF lokal + sitasi; LLM opsional) · **Write agents ber-approval ✅** (3 draft tools, human-in-the-loop) · **Document OCR ⬜ (teks saja), Report generator ⬜, evaluation datasets ⬜, prompt-injection test suite ⬜**.

### FR-015 SaaS Management — 🟡 PARTIAL
Plans (4) + entitlements data + upgrade/downgrade (invoice flow) + trial + payment records + platform console (tenant list, suspend, konfirmasi invoice) ✅ · **Enforcement entitlement per-fitur di backend 🟡 (quota AI belum diblokir), annual billing ⬜, grace period ⬜, cancellation ⬜, self-service onboarding/signup ⬜, payment gateway nyata ⬜ (abstraction MANUAL ✅)**.

## §6 Industry Packs — ⬜ NOT (semua)
Pack A–F belum ada. Catatan arsitektur: core (inventory/sales/purchase/finance) sudah reusable; pack direkomendasikan dibangun sebagai modul konfigurasi + entitas tambahan (BOM, POS, project) — lihat ROADMAP.

## §7 Roles — 🟡 PARTIAL
15 role tenant sistem ✅ + custom roles ✅ (tabel Role dinamis) · sesuai daftar Orvanta: **Accountant ⬜ (dekat Finance Staff), Production Manager/Staff ⬜, Project Manager ⬜, Employee self-service ⬜, External Auditor ≈ AUDITOR ✅** · Platform roles: Super Admin ✅ (isPlatformAdmin); **Platform Finance/Support/Auditor ⬜**.

## §8 Business Workflows
Sales-to-Cash ✅ (kecuali Lead/Quotation) · Procure-to-Pay ✅ · Inventory Lifecycle ✅ · Record-to-Report ✅ (closing UI ⬜) · Hire-to-Retire 🟡 (onboarding→payroll ✅; attendance/leave/offboarding ⬜).

## NFR snapshot
- **NFR-001 Security**: isolasi tenant (test) ✅, RBAC ✅, rate limit ✅, audit ✅, headers ✅, secrets di env ✅ · MFA/SSO ⬜ · file upload (modul dokumen teks) 🟡
- **NFR-002 Performance**: target p95 **belum di-load-test** 🔵 · pagination sudah umum ✅ · AI/report sync (PRD minta async untuk heavy) ⬜
- **NFR-003 Availability**: healthcheck compose ✅ · **monitoring/alerting (Prometheus/Sentry) ⬜**, DR drill 🔵
- **NFR-004 Scalability**: stateless app ✅ (scale horizontal siap) · **background queue ⬜**
- **NFR-005 Reliability**: transaksi ✅, idempotency ✅, constraints ✅, audit ✅ · retry/DLQ ⬜ (belum ada queue)
- **NFR-006 Compliance**: desain audit-friendly ✅ · **review hukum/pajak/keamanan profesional 🔵** (wajib per PRD sebelum klaim komersial)

## Deployment (Phase 8)
Docker + compose (app/postgres/redis/nginx/backup) ✅, CI (lint+tsc+test+build+smoke) ✅, migrasi (prisma db push / migrate ⬜ gunakan `prisma migrate` untuk prod) 🟡, restore verification script ⬜ 🔵, dedicated/on-prem docs ⬜.

## Top 20 gap prioritas (urutan rekomendasi)
1. Multi-company per tenant + konsolidasi laporan (FR-002/3, Enterprise)
2. Entitlement enforcement backend (kuota AI & fitur per plan — FR-015)
3. Quotation & Lead + credit-limit enforcement (FR-005)
4. Approval workflow untuk semua docType (FR-012) + payroll approval
5. Stock opname, batch/serial/expiry (FR-007)
6. Attendance/leave/overtime + payroll approval (FR-010)
7. CRM: leads, pipeline, kontak, CLV (FR-009)
8. Project & Service Management (FR-011)
9. Password reset + email + MFA + sesi UI (FR-001)
10. Excel/PDF export + custom report builder (FR-013)
11. Expense module & budgeting + period closing UI (FR-008)
12. Departements & cost centers sebagai entitas (FR-003)
13. Industry Pack Trading/Distribution (paling dekat dengan core) lalu Retail/F&B/Manufaktur/Services/Konstruksi (§6)
14. Product variants/bundles/images/import (FR-004)
15. Supplier performance & procurement analytics (FR-006)
16. Monitoring/alerting + background queue + load testing (NFR-002/3/4)
17. Platform roles tambahan + audit login UI (FR-001/§7)
18. Multi-currency + timezone (FR-003)
19. AI: report generator, anomaly detection, eval dataset, prompt-injection test (FR-014)
20. Compliance review profesional (NFR-006) sebelum klaim komersial

## Kesimpulan
Platform **sudah kuat sebagai core ERP SaaS multi-tenant** (P0–P3 PRD master implementation: fasa 0,1,2,3,5 sebagian, 6 inti, 7 inti, 8 dasar) dan **layak pilot terkontrol untuk segmen small–medium trading/distribution**. Untuk memenuhi PRD Orvanta penuh (terutama Enterprise & Industry Packs), pekerjaan terbesar adalah: multi-company, industry packs, project management, CRM penuh, HR operasional (absensi/cuti), quotation/lead, entitlement enforcement, serta validasi NFR (load test, monitoring, compliance review). Detail rencana: `docs/DEVELOPMENT_ROADMAP.md` (bagian Orvanta) dan risiko di `docs/RISK_REGISTER.md`.
