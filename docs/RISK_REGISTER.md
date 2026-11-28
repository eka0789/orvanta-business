# RISK_REGISTER.md — Orvanta Business (Phase 0)

| ID | Risiko | Prob | Dampak | Mitigasi | Status |
|---|---|---|---|---|---|
| R-01 | Klaim "enterprise-ready" sebelum multi-company + konsolidasi & load test | Sedang | Reputasi/SLA | Ikuti batasan pilot: segmen SMB trading; selesaikan Top-20 gap (PRD_CONFORMANCE.md) | Terbuka |
| R-02 | SQL injection / XSS / CSRF regressions saat fitur baru | Rendah | Keamanan | Prisma parameterized + zod + headers; tambah security test suite (Phase 9) | Terkendali |
| R-03 | Konkurensi stok di PostgreSQL (row-lock belum dipasang) | Sedang | Integritas stok | Terdokumentasi ADR-002; wajib sebelum prod multi-user tinggi | Terbuka |
| R-04 | AI menjawab di luar izin user | Rendah | Keamanan/privasi | Tools ber-RBAC + tanpa SQL bebas + log; tambah eval dataset & prompt-injection test (FR-014) | Terkendali |
| R-05 | Kehilangan data produksi | Rendah | Kritikal | Backup harian compose; **restore drill belum pernah dijalankan** 🔵 | Terbuka |
| R-06 | Kepatuhan (UU PDP/pajak) tanpa review profesional | Sedang | Legal | PRD NFR-006 sendiri mewajibkan review — jadwalkan sebelum komersialisasi | Terbuka |
| R-07 | Migrasi SQLite→PostgreSQL menemukan mismatch | Rendah-Menang | Data | Prisma portable (tanpa enum/native type); uji migrate di staging | Terkendali |
| R-08 | Konkurensi agen AI tulis menghasilkan dokumen ganda | Rendah | Data | Idempotency + status DRAFT + audit; konfirmasi manusia wajib | Terkendali |
| R-09 | Performa dashboard/laporan pada volume besar | Sedang | UX | Pagination umum; async + queue + load test (NFR-002) 🔵 | Terbuka |
| R-10 | Ketergantungan satu maintainer/knowledge | Sedang | Operasional | Dokumentasi lengkap (docs/), konvensi konsisten, test sebagai spesifikasi | Terkendali |

## Definition of Done untuk menutup risiko
- R-01/R-09: hasil load test laporan + remediasi.
- R-03: `FOR UPDATE` + concurrency test hijau di Postgres.
- R-05: backup→restore drill terdokumentasi di staging.
- R-06: memo review profesional (legal/akuntan/keamanan).
