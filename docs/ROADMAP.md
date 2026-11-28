# BusinessOS AI — Development Roadmap

Prioritas: P0 keamanan & integritas data → P5 enterprise. Status diverifikasi terhadap kode & test per 2026-11-28 (bukti: `docs/PROGRESS_REPORT.md`).

## P0 — Security & Data Integrity (Foundation) — ✅ SELESAI
| Item | Status |
|---|---|
| Scaffold Next.js 15 + TS strict + Tailwind v4 + Prisma | ✅ |
| Multi-tenant schema (tenantId semua tabel bisnis, unique tenant-aware) | ✅ |
| Auth: login/logout/session JWT httpOnly, bcrypt, revoke, rate-limit | ✅ |
| RBAC backend (13 role sistem, requirePermission per endpoint) | ✅ |
| Tenant isolation di semua query service + test cross-tenant | ✅ (test hijau) |
| Idempotency keys endpoint transaksional | ✅ |
| Security headers + audit log append-only | ✅ |
| Double-entry engine wajib balance + immutable journal + reversal | ✅ (test hijau) |
| Stock ledger immutable + transaksi atomik + anti stok negatif | ✅ (test hijau) |

## P1 — Core ERP — ✅ SELESAI (v1)
| Item | Status |
|---|---|
| Design system UI + app shell (sidebar/topbar/dark mode OS) | ✅ |
| Products, categories, units & konversi | ✅ |
| Warehouses & branches (schema + seed + master API) | ✅ |
| Inventory: adjustment+ jurnal, transfer atomik, ledger, WAC | ✅ |
| Sales: SO → reservation → DO → invoice → payment (jurnal otomatis) | ✅ (smoke E2E) |
| Purchasing: PR → approval → PO → GR → invoice → payment | ✅ (API; UI GR parsial per baris = backlog) |
| Customers & suppliers master | ✅ |
| Executive dashboard (agregat real, filter periode+cabang) | ✅ |

## P2 — Finance & Accounting (lanjutan)
| Item | Status |
|---|---|
| COA, jurnal manual+reversal, trial balance | ✅ |
| P&L, Balance Sheet, AR/AP aging, cash flow | ✅ (v1) |
| Form payment supplier UI + daftar invoice supplier | ✅ (endpoint + UI) |
| GR parsial per baris (UI + endpoint detail PO) | ✅ |
| Bank reconciliation, fixed assets, budgeting | ⬜ backlog |
| Fiscal period closing UI | ⬜ backlog (kontrol posting sudah jalan) |
| Export CSV daftar utama | ✅ (client-side; Excel/PDF ⬜ backlog) |

## P3 — Workflow & Reporting lanjutan
| Item | Status |
|---|---|
| Approval engine multi-level amount-based (PR) | ✅ (API + inbox UI) |
| Notifikasi in-app (bell + inbox + tandai terbaca) | ✅ |
| Manajemen pengguna & role (admin UI) | ✅ |
| Retur penjualan/pembelian (service + jurnal + stok + API + halaman daftar) | ✅ |
| CRM pipeline, HR & payroll | ⬜ backlog |
| Email/WhatsApp notifications queue | ⬜ backlog |

## P4 — AI Intelligence
| Item | Status |
|---|---|
| Provider abstraction OpenAI-compatible + fallback mode analitik lokal | ✅ |
| AI Assistant: 10 predefined tools ber-RBAC, log eksekusi, usage metering, kill-switch | ✅ |
| AI Inventory Forecast: MA 90 hari + safety stock (z=1.65) + estimasi stockout | ✅ |
| UI Assistant chat + halaman forecast | ✅ |
| Narasi LLM penuh (set AI_API_KEY), dokumen OCR+RAG, agent aksi tulis ber-approval | ⬜ backlog |

## P5 — SaaS Billing & Enterprise
| Item | Status |
|---|---|
| Plans (4 tier) + entitlements + subscription schema + seed | ✅ (fondasi) |
| Checkout, payment gateway abstraction, usage metering penuh, platform admin console | ⬜ backlog |

## Acceptance per fase
- P0: test cross-tenant hijau, jurnal selalu balance, ledger konsisten (`npm test` → 22 passed).
- P1: alur SO→DO→INV→Payment end-to-end terbukti (`scripts/smoke-test.mjs` → all passed, dev & prod build).
- Setiap fase: `npm run build` + `npm test` hijau sebelum dinyatakan selesai (saat ini keduanya hijau).
