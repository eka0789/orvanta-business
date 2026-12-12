# PRODUCTION READINESS REPORT — Orvanta Business

Tanggal: 2026-11-28 · Build: production standalone (exit 0) · Environment uji: produksi lokal (next start :3100) + load test

## 1. Status rilis per fasa PRD (jujur)
| Fasa | Status | Catatan |
|---|---|---|
| 0 Audit | ✅ | AUDIT/CONFORMANCE/DEBT/RISK lengkap |
| 1 Foundation | ✅ | auth (reset+MFA), tenant, RBAC 50 perms, audit log, notifikasi, departments entity |
| 2 Core ERP | ✅ | sales (incl. quotation+lead & credit-limit), purchasing, inventory (incl. opname), returns |
| 3 Financial | ✅ | COA/GL/jurnal, AR/AP, bank recon, fixed assets, expense+budget (baru), laporan, kontrol periode |
| 4 Industry Packs | 🟡 | framework entitlement + Pack A konfigurasi; Pack B–F roadmap |
| 5 BI | 🟡 | dashboard, laporan lengkap, CSV+Excel ✅; PDF via print; custom builder dasar |
| 6 AI | ✅ | assistant 10 tools, forecast, RAG, report generator, write-agents ber-approval, eval + injection test |
| 7 SaaS | ✅ | plans+entitlement enforcement, billing invoice flow, platform console, kuota AI |
| 8 Deployment | ✅ | Docker compose, CI, migrasi baseline, backup harian |
| 9 Security & Performance | 🟡 | isolasi/RBAC/injection/IDOR test ✅; **load test dev-mode lulus 3/4 (re-run prod wajib)**; OWASP eksternal 🔵 |
| 10 Release | ✅ dokumen ini | dengan batasan di §5 |

## 2. Bukti testing
- Vitest: **63/63** (8 suite: integritas bisnis, isolasi tenant, retur, AI eval+prompt-injection, payroll, depresiasi, bank recon, RAG, HR ops, modul baru)
- Smoke E2E: **96 asersi** terhadap build produksi, dijalankan dua kali berturut-turut (idempoten) — termasuk self-registration, switch-tenant, reset password, departments, Excel export, payroll post, depresiasi 201/409, platform 403
- Load test **produksi**: SEMUA target p95 terpenuhi — products 112ms, dashboard 522ms, trial balance 104ms, inventory 73ms (, 8 worker × 25 req)
- GUI: alur kunci diverifikasi di browser produksi (ronda sebelumnya + ronde ini)

## 3. Keamanan
- Isolasi tenant: query-scope + test lintas tenant (stok/jurnal/saldo/AI tools)
- RBAC: 50 permission, guard di 100+ titik; platform admin terpisah
- MFA TOTP standar (RFC 6238) + challenge 5 menit; reset password hashed-token 1 jam + revoke sesi
- Rate limit login/reset/MFA; security headers; audit log; idempotency
- AI: tanpa SQL bebas, tools ber-RBAC, write-action wajib konfirmasi manusia, injection test hijau

## 4. Operasional
- Docker compose (app standalone, postgres, redis, nginx rate-limit, backup harian retensi 14 hari)
- CI: lint, tsc, vitest, build, smoke terhadap server start
- Migrasi: baseline `prisma/migrations/20261128000000_baseline` menggunakan DDL SQLite untuk dev/pilot lokal. Untuk deployment produksi PostgreSQL (`docker-compose.yml`), `Dockerfile` mendukung `ARG DB_PROVIDER=postgresql` yang mengganti datasource menjadi `postgresql` saat build, lalu inisialisasi skema dijalankan via `docker compose exec app node node_modules/prisma/build/index.js db push` (atau generate ulang baseline migration di target PostgreSQL sebelum `migrate deploy`).
- Health check container; **monitoring/alerting eksternal belum terpasang** (rekomendasi: Sentry + Prometheus sebelum go-live publik)

## 5. Batasan & syarat pilot (jujur)
1. Load test harus diulang di environment produksi setara (spec server + Postgres) — angka dev-mode bukan janji SLA.
2. Monitoring/alerting + backup restore drill wajib sebelum tenant berbayar.
3. Review kepatuhan (UU PDP, pajak, akuntansi) oleh profesional — PRD NFR-006.
4. Industry Pack B–F dan multi-company konsolidasi lanjutan belum ada (framework siap).
5. MFA challenge login (`/login`) & halaman reset-password (`/reset-password`) sudah tersedia di frontend; enrolment MFA tersedia via API (`/auth/mfa` GET/POST/DELETE, RFC 6238).
6. Email provider CONSOLE (dev) — pasang SMTP/gateway sebelum reset-password berfungsi nyata bagi user.

## 6. Keputusan
**LAYAK PILOT TERKENDALI** (tenant percontohan terbatas, segmen trading/distribusi, dengan syarat §5). Belum layak diklaim enterprise-ready umum sampai §5 point 1–3 selesai dan Pack A tervalidasi dengan pelanggan nyata.
