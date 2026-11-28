# BusinessOS AI — RBAC Permission Matrix

Sumber kebenaran: `src/server/domain/rbac.ts` (SYSTEM_ROLES). Backend menegakkan via `requirePermission()`; menu UI hanya kosmetik.

## Role sistem

| Role | Scope utama |
|---|---|
| OWNER | Semua permission (*) |
| DIRECTOR | View/export semua + approve penjualan & pembelian |
| GENERAL_MANAGER | View/export semua + approve penjualan, pembelian, penyesuaian stok |
| BRANCH_MANAGER | Operasional cabang: SO/DO/invoice, PR, approve stok & PR |
| FINANCE_MANAGER | Keuangan penuh: jurnal, payment AR/AP, invoice supplier, reverse |
| FINANCE_STAFF | Input jurnal, payment, invoice supplier (tanpa post/reverse) |
| SALES_MANAGER | Siklus penjualan penuh + post invoice |
| SALES_STAFF | Buat SO/update, draft invoice |
| PURCHASING_MANAGER | Siklus pembelian penuh + approve PR/PO |
| PURCHASING_STAFF | Buat PR/PO, draft invoice |
| WAREHOUSE_MANAGER | Operasi stok + approve penyesuaian + GR + DO |
| WAREHOUSE_STAFF | Operasi stok, DO, GR |
| AUDITOR | View + export semua, tanpa aksi mutasi |

## Matriks (ringkas)

| Permission | OWNER | DIR | GM | BR.MGR | FIN.MGR | FIN.STF | SLS.MGR | SLS.STF | PRC.MGR | PRC.STF | WH.MGR | WH.STF | AUD |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| dashboard.view | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| products.view / create / update / delete | ✓ | ✓ | — | ✓ | — | — | — | — | — | — | — | — | — |
| inventory.view / export | ✓ | ✓ | ✓ | ✓ | ✓ | — | — | — | — | — | ✓ | — | ✓ |
| inventory.operation | ✓ | — | — | ✓ | — | — | — | — | — | — | ✓ | ✓ | — |
| inventory.adjust.approve | ✓ | — | ✓ | ✓ | — | — | — | — | — | — | ✓ | — | — |
| sales.view / export | ✓ | ✓ | ✓ | ✓ | ✓ | — | ✓ | — | — | — | — | — | ✓ |
| sales.order.create / update | ✓ | — | — | ✓ | — | — | ✓ | ✓ | — | — | — | — | — |
| sales.delivery.post | ✓ | — | — | ✓ | — | — | ✓ | — | — | — | ✓ | ✓ | — |
| sales.invoice.create | ✓ | — | — | ✓ | — | — | ✓ | ✓ | — | — | — | — | — |
| sales.invoice.post | ✓ | — | — | — | — | — | ✓ | — | — | — | — | — | — |
| sales.payment.create / post | ✓ | — | — | — | ✓ | ✓ | — | — | — | — | — | — | — |
| sales.approve | ✓ | ✓ | ✓ | ✓ | — | — | ✓ | — | — | — | — | — | — |
| purchasing.view / export | ✓ | ✓ | ✓ | — | ✓ | — | — | — | ✓ | ✓ | — | — | ✓ |
| purchasing.pr.create | ✓ | — | — | ✓ | — | — | — | — | ✓ | ✓ | — | — | — |
| purchasing.pr.approve | ✓ | ✓ | ✓ | ✓ | — | — | — | — | ✓ | — | — | — | — |
| purchasing.order.create | ✓ | — | — | — | — | — | — | — | ✓ | ✓ | — | — | — |
| purchasing.order.approve | ✓ | ✓ | ✓ | — | — | — | — | — | ✓ | — | — | — | — |
| purchasing.receipt.post | ✓ | — | — | — | — | — | — | — | ✓ | — | ✓ | ✓ | — |
| purchasing.invoice.create / post | ✓ | — | — | — | ✓ | ✓ | — | — | — | — | — | — | — |
| purchasing.payment.create / post | ✓ | — | — | — | ✓ | ✓ | — | — | — | — | — | — | — |
| finance.view / export | ✓ | ✓ | ✓ | — | ✓ | ✓ | — | — | — | — | — | — | ✓ |
| finance.journal.create | ✓ | — | — | — | ✓ | ✓ | — | — | — | — | — | — | — |
| finance.journal.post / reverse | ✓ | — | — | — | ✓ | — | — | — | — | — | — | — | — |
| approvals.view / decide | ✓ | ✓ | ✓ | ✓ | ✓ | — | — | — | — | — | — | — | — |
| settings.* / users.* / roles.* | ✓ | — | — | — | — | — | — | — | — | — | — | — | — |
| ai.use | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — |

Catatan:
- Role **custom** per tenant didukung (tabel `Role` + `RolePermission` dinamis).
- Branch scoping: `TenantUser.branchIdsJson` membatasi data per cabang (kosong = semua).
- Approval workflow menggunakan `approverRoleCode` per step — approver wajib memegang role tersebut (`decideApproval` memvalidasi).
