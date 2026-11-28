# DEVELOPMENT_ROADMAP.md — Orvanta Business (gap-driven, berdasarkan PRD v1.0)

> Basis: implementasi existing (lihat `PRD_CONFORMANCE.md`). Fasa mengikuti master implementation prompt PRD; fasa 0–3 inti & 6–8 dasar SUDAH dijalankan — yang tersisa diperinci di bawah.

## Status per fasa PRD
| Fasa PRD | Status |
|---|---|
| 0 Audit | ✅ dokumen ini + AUDIT/CONFORMANCE/DEBT/RISK |
| 1 Foundation | ✅ (branding Orvanta ⬜, departments entity ⬜) |
| 2 Core ERP | ✅ (quotation/lead ⬜, credit-limit enforce ⬜, opname ⬜) |
| 3 Financial | ✅ (expense module ⬜, budgeting ⬜, closing UI ⬜) |
| 4 Industry Packs | ⬜ mulai dari nol (Pack A dulu) |
| 5 BI | 🟡 (PDF/Excel ⬜, custom report ⬜, laporan HR ⬜) |
| 6 AI | 🟡 (report generator ⬜, anomaly ⬜, OCR ⬜, eval ⬜; inti ✅) |
| 7 SaaS | 🟡 (entitlement enforce ⬜, annual ⬜, grace ⬜, cancel ⬜, signup ⬜, gateway ⬜) |
| 8 Deployment | 🟡 (prisma migrate ⬜, restore drill ⬜, on-prem docs ⬜) |
| 9 Security & Performance | 🔵 security test suite + load test + AI eval — belum dijalankan |
| 10 Production Release | 🔵 setelah 9 + laporan readiness |

## Backlog eksekusi berikutnya (urut prioritas, estimasi relatif)
### Sprint A — Prasyarat komersial kecil (cepat, dampak besar)
1. Rebranding Orvanta Business (shell/login/metadata/dokumen) — murni kopi.
2. Entitlement middleware per fitur + enforcement kuota AI (FR-015).
3. `prisma migrate` baseline + CI migrate deploy (tech debt #1).
4. GET `/sales/invoices/[id]` + form retur per-baris (tech debt #4).
5. Credit-limit enforcement saat SO (gap FR-005).
### Sprint B — Identity & workflow
6. Password reset + email verification (butuh mailer provider abstraction) + MFA TOTP (FR-001).
7. Approval workflow dipasang ke semua docType (FR-012) + payroll approval.
8. Departments & Cost Centers sebagai entitas (FR-003) + laporan per departemen.
### Sprint C — Sales & CRM
9. Leads + Quotation (SO dari quotation) (FR-005).
10. CRM: kontak multi, pipeline, segmentasi, CLV (FR-009).
### Sprint D — Inventory & HR operasional
11. Stock opname dokumen; batch/serial/expiry (opsional per produk) (FR-007).
12. Attendance, leave, overtime + integrasi ke payroll (FR-010).
### Sprint E — Multi-company & Enterprise
13. Multi-company per tenant + konsolidasi laporan (FR-002/3, Enterprise).
14. MFA wajib + SSO (SAML/OIDC) untuk Enterprise (FR-001).
### Sprint F — Product & reporting depth
15. Variants/bundles/images/import produk (FR-004).
16. Excel/PDF export + custom report builder (FR-013).
17. Expense module + budgeting + period closing UI (FR-008).
### Sprint G — Industry Packs (§6) — satu pack per sprint
18. Pack A Trading & Distribution (terdekat dengan core) → B Retail/POS → C F&B (BOM) → D Manufaktur → E Professional Services (project mgmt — juga menutup FR-011) → F Konstruksi.
### Sprint H — AI depth (FR-014)
19. Report generator, anomaly detection, eval dataset + prompt-injection test, OCR.
### Sprint I — NFR & release (Phase 9–10)
20. Security test suite (OWASP), load test + remediasi, queue + async AI/export, monitoring/alerting, restore drill, laporan production readiness (klaim hanya sesuai bukti).

## Definisi selesai
Setiap item: kode + test hijau + halaman UI (bila user-facing) + dokumentasi API + entri di laporan progres. Fasa ditutup dengan `npm test`, `npm run build`, dan laporan sesuai format PRD (fitur selesai/teruji/parcial/belum + known issues).
