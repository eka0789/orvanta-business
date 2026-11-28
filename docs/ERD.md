# BusinessOS AI — Entity Relationship Diagram (core)

> Schema lengkap: `prisma/schema.prisma` (53 model). Diagram ini menampilkan alur inti.

```mermaid
erDiagram
    Tenant ||--o| Company : has
    Tenant ||--o{ Branch : has
    Tenant ||--o{ Role : has
    Branch ||--o{ Warehouse : has
    Tenant ||--o{ Subscription : billed
    Subscription }o--|| SubscriptionPlan : plan

    TenantUser }o--|| User : identity
    TenantUser }o--o{ UserRole : grants
    UserRole }o--|| Role : role
    Role ||--o{ RolePermission : allows

    ProductCategory ||--o{ Product : groups
    Unit ||--o{ Product : "base unit"
    Product ||--o{ StockBalance : stock
    Warehouse ||--o{ StockBalance : holds
    Warehouse ||--o{ StockMovement : ledger
    Product ||--o{ StockMovement : "moves"
    SalesOrder ||--o{ StockReservation : reserves

    Customer ||--o{ SalesOrder : orders
    SalesOrder ||--o{ SalesOrderItem : lines
    SalesOrderItem ||--o{ DeliveryOrderItem : delivered
    SalesOrder ||--o{ DeliveryOrder : shipments
    DeliveryOrder ||--o{ DeliveryOrderItem : lines
    SalesOrder ||--o{ SalesInvoice : bills
    SalesInvoice ||--o{ SalesInvoiceItem : lines
    SalesInvoice ||--o{ PaymentAllocation : settled
    CustomerPayment ||--o{ PaymentAllocation : allocates

    Supplier ||--o{ PurchaseOrder : supplies
    PurchaseRequest ||--o{ PurchaseRequestItem : lines
    PurchaseRequest ||--o{ ApprovalRequest : approval
    PurchaseOrder ||--o{ PurchaseOrderItem : lines
    PurchaseOrder ||--o{ GoodsReceipt : receives
    GoodsReceipt ||--o{ GoodsReceiptItem : lines
    PurchaseOrder ||--o{ SupplierInvoice : billed
    SupplierInvoice ||--o{ SupplierPaymentAllocation : settled
    SupplierPayment ||--o{ SupplierPaymentAllocation : allocates

    JournalEntry ||--o{ JournalLine : lines
    Account ||--o{ JournalLine : posts
    FiscalPeriod ||--o{ JournalEntry : closes
    SalesInvoice }o--o| JournalEntry : "AR journal"
    DeliveryOrder }o--o| JournalEntry : "COGS journal"
    CustomerPayment }o--o| JournalEntry : "cash-in journal"
    SupplierInvoice }o--o| JournalEntry : "AP journal"
    SupplierPayment }o--o| JournalEntry : "cash-out journal"
```

## Invariants penting

| Invariant | Penegakan |
|---|---|
| `JournalLine` debit == credit per entry | `JournalService.postJournal` + double-check post-insert |
| `StockMovement` ledger == `StockBalance.qtyOnHand` | applyMovement atomik dalam satu transaksi; test `business-integrity` |
| `qtyAvailable = qtyOnHand - qtyReserved` | computed; reservation tidak menyentuh on-hand |
| Delivery qty ≤ SO outstanding | `postDelivery` validasi per baris |
| Payment allocation ≤ invoice outstanding | `postCustomerPayment`/`postSupplierPayment` |
| Dokumen unik per tenant | `@@unique([tenantId, code])` semua dokumen |
| Idempotent transaksi | tabel `IdempotencyKey` + header `Idempotency-Key` |
| Jurnal terkunci periode | `FiscalPeriod.status` OPEN/CLOSED dicek saat posting |
