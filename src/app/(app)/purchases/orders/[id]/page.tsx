'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useParams } from 'next/navigation'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { formatRupiah, formatNumber, formatDate } from '@/lib/utils'
import { useCan } from '@/lib/session'
import { Button, Card, CardHeader, PageHeader, LoadingState, ErrorState, EmptyState, Badge, Field, Input, Table, THead, TH, TBody, TR, TD, statusLabel } from '@/components/ui'
import { useToast } from '@/components/toast'
import { useConfirm } from '@/components/confirm'
import { Check, FileText, PackageCheck } from 'lucide-react'

interface POItem {
  id: string
  qty: string
  receivedQty: string
  price: string
  discountPercent: string
  taxRatePercent: string
  subtotal: string
  taxAmount: string
  total: string
  product: { code: string; name: string }
}

interface GRItem {
  qty: string
  unitCost: string
  product: { code: string; name: string }
}

interface GRRow {
  id: string
  code: string
  status: string
  receivedDate: string
  items: GRItem[]
}

interface SIRow {
  id: string
  code: string
  status: string
  total: string
  paidAmount: string
  invoiceDate: string
  dueDate: string
}

interface PODetail {
  id: string
  code: string
  orderDate: string
  expectedDate: string | null
  status: string
  notes: string | null
  subtotal: string
  taxAmount: string
  total: string
  supplier: { id: string; code: string; name: string; paymentTermDays: number }
  warehouse: { code: string; name: string }
  items: POItem[]
  goodsReceipts: GRRow[]
  supplierInvoices: SIRow[]
}

interface ReceiveResult { goodsReceipt: { id: string; code: string } }
interface InvoiceResult { id: string; code: string }

function outstandingOf(it: POItem): number {
  return Math.max(0, (Number(it.qty) || 0) - (Number(it.receivedQty) || 0))
}

export default function PurchaseOrderDetailPage() {
  const { id } = useParams<{ id: string }>()
  const qc = useQueryClient()
  const can = useCan()
  const toast = useToast()
  const confirm = useConfirm()

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['purchase-order', id],
    queryFn: () => api<PODetail>(`/purchases/orders/${id}`),
  })

  // qty penerimaan per baris (default = outstanding)
  const [receiptQty, setReceiptQty] = useState<Record<string, string>>({})
  const [supplierDocumentNo, setSupplierDocumentNo] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const initializedRef = useRef<string | null>(null)

  useEffect(() => {
    if (data && data.id !== initializedRef.current) {
      initializedRef.current = data.id
      setReceiptQty(Object.fromEntries(data.items.map((it) => [it.id, String(outstandingOf(it))])))
    }
  }, [data])

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['purchase-order', id] })
    qc.invalidateQueries({ queryKey: ['purchase-orders'] })
  }

  const confirmAction = useMutation({
    mutationFn: () => api('/purchases/orders', { method: 'PUT', body: JSON.stringify({ orderId: id, action: 'confirm' }) }),
    onSuccess: () => {
      invalidate()
      toast.success('Order dikonfirmasi', 'PO siap menerima barang (Goods Receipt).')
    },
    onError: (e) => toast.error('Gagal', e.message),
  })

  const receiveAction = useMutation({
    mutationFn: (receiptLines: { purchaseOrderItemId: string; qty: number }[]) =>
      api<ReceiveResult>('/purchases/orders', { method: 'PUT', body: JSON.stringify({ orderId: id, action: 'receive', receiptLines }) }),
    onSuccess: (result) => {
      initializedRef.current = null
      setReceiptQty({})
      invalidate()
      toast.success('Penerimaan diposting', `Goods Receipt ${result.goodsReceipt.code} berhasil dibuat.`)
    },
    onError: (e) => toast.error('Gagal', e.message),
  })

  const invoiceAction = useMutation({
    mutationFn: () => api<InvoiceResult>('/purchases/orders', {
      method: 'PUT',
      body: JSON.stringify({ orderId: id, action: 'invoice', ...(supplierDocumentNo.trim() ? { supplierDocumentNo: supplierDocumentNo.trim() } : {}) }),
    }),
    onSuccess: (result) => {
      setSupplierDocumentNo('')
      invalidate()
      toast.success('Faktur dibuat', `Faktur supplier ${result.code} berhasil dibuat.`)
    },
    onError: (e) => toast.error('Gagal', e.message),
  })

  if (isLoading) return <LoadingState />
  if (error || !data) return <ErrorState message={error?.message ?? 'Purchase order tidak ditemukan.'} onRetry={error ? refetch : undefined} />

  const status = data.status
  const canReceive = (status === 'CONFIRMED' || status === 'PARTIALLY_RECEIVED') && can('purchasing.receipt.post')
  const invoiceable = (status === 'PARTIALLY_RECEIVED' || status === 'COMPLETED') && can('purchasing.invoice.post')

  const submitConfirm = async () => {
    const ok = await confirm({
      title: 'Konfirmasi Order',
      message: `Konfirmasi purchase order ${data.code}? Order siap menerima barang setelah dikonfirmasi.`,
      confirmLabel: 'Ya, konfirmasi',
    })
    if (!ok) return
    setFormError(null)
    confirmAction.mutate()
  }

  const submitReceive = () => {
    setFormError(null)
    const lines: { purchaseOrderItemId: string; qty: number }[] = []
    for (const it of data.items) {
      const raw = receiptQty[it.id] ?? '0'
      const n = Number(raw)
      if (!Number.isFinite(n) || n < 0) {
        setFormError(`Qty penerimaan untuk ${it.product.code} tidak valid.`)
        return
      }
      if (n > outstandingOf(it)) {
        setFormError(`Qty penerimaan ${it.product.code} melebihi jumlah outstanding (${formatNumber(outstandingOf(it))}).`)
        return
      }
      if (n > 0) lines.push({ purchaseOrderItemId: it.id, qty: n })
    }
    if (lines.length === 0) {
      setFormError('Isi qty penerimaan (> 0) minimal pada satu baris item.')
      return
    }
    receiveAction.mutate(lines)
  }

  const submitInvoice = async () => {
    const ok = await confirm({
      title: 'Buat Faktur Supplier',
      message: 'Buat faktur supplier untuk seluruh barang yang sudah diterima pada order ini?',
      confirmLabel: 'Ya, buat faktur',
    })
    if (!ok) return
    setFormError(null)
    invoiceAction.mutate()
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={data.code}
        description={`${data.supplier.name} • ${data.warehouse.code} • ${formatDate(data.orderDate)}`}
        action={(
          <>
            <Badge status={status}>{statusLabel(status)}</Badge>
            {status === 'DRAFT' && can('purchasing.order.approve') && (
              <Button size="sm" loading={confirmAction.isPending} onClick={submitConfirm}>
                <Check className="h-4 w-4" /> Konfirmasi Order
              </Button>
            )}
          </>
        )}
      />

      {formError && (
        <div className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:bg-rose-950 dark:text-rose-300">{formError}</div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader title="Supplier" />
          <dl className="space-y-2.5 p-5 text-sm">
            <InfoRow label="Nama" value={data.supplier.name} />
            <InfoRow label="Kode" value={data.supplier.code} />
            <InfoRow label="Termin Pembayaran" value={`${data.supplier.paymentTermDays} hari`} />
          </dl>
        </Card>
        <Card>
          <CardHeader title="Gudang Tujuan" />
          <dl className="space-y-2.5 p-5 text-sm">
            <InfoRow label="Kode" value={data.warehouse.code} />
            <InfoRow label="Nama" value={data.warehouse.name} />
            <InfoRow label="Target terima" value={data.expectedDate ? formatDate(data.expectedDate) : '—'} />
          </dl>
        </Card>
        <Card>
          <CardHeader title="Total" />
          <dl className="space-y-2.5 p-5 text-sm">
            <InfoRow label="Subtotal" value={formatRupiah(data.subtotal)} />
            <InfoRow label="Pajak" value={formatRupiah(data.taxAmount)} />
            <InfoRow label="Total order" value={<span className="text-base font-semibold">{formatRupiah(data.total)}</span>} />
          </dl>
        </Card>
      </div>

      <Card>
        <CardHeader
          title="Item Order"
          subtitle={canReceive ? 'Isi kolom Terima untuk posting penerimaan parsial per baris' : undefined}
          action={canReceive && (
            <Button size="sm" loading={receiveAction.isPending} onClick={submitReceive}>
              <PackageCheck className="h-4 w-4" /> Posting Penerimaan (GR)
            </Button>
          )}
        />
        <Table>
          <THead>
            <TR>
              <TH>Produk</TH>
              <TH className="text-right">Qty Order</TH>
              <TH className="text-right">Diterima</TH>
              <TH className="text-right">Outstanding</TH>
              <TH className="text-right">Harga</TH>
              <TH className="text-right">Subtotal</TH>
              {canReceive && <TH className="text-right">Terima</TH>}
            </TR>
          </THead>
          <TBody>
            {data.items.map((it) => {
              const outstanding = outstandingOf(it)
              return (
                <TR key={it.id}>
                  <TD>
                    <p className="font-medium text-slate-900 dark:text-slate-100">{it.product.name}</p>
                    <p className="text-xs text-slate-400">{it.product.code}</p>
                  </TD>
                  <TD className="text-right tabular-nums">{formatNumber(it.qty)}</TD>
                  <TD className="text-right tabular-nums">{formatNumber(it.receivedQty)}</TD>
                  <TD className="text-right font-medium tabular-nums">{formatNumber(outstanding)}</TD>
                  <TD className="text-right tabular-nums">{formatRupiah(it.price)}</TD>
                  <TD className="text-right tabular-nums">{formatRupiah(it.subtotal)}</TD>
                  {canReceive && (
                    <TD className="text-right">
                      <Input
                        type="number"
                        min="0"
                        max={String(outstanding)}
                        step="any"
                        disabled={outstanding <= 0 || receiveAction.isPending}
                        value={receiptQty[it.id] ?? ''}
                        onChange={(e) => setReceiptQty((m) => ({ ...m, [it.id]: e.target.value }))}
                        className="ml-auto w-24 text-right"
                        aria-label={`Qty terima ${it.product.code}`}
                      />
                    </TD>
                  )}
                </TR>
              )
            })}
          </TBody>
        </Table>
      </Card>

      {invoiceable && (
        <Card>
          <CardHeader
            title="Buat Faktur Supplier"
            subtitle="Dibuat dari seluruh barang yang sudah diterima pada order ini"
            action={(
              <Button size="sm" loading={invoiceAction.isPending} onClick={submitInvoice}>
                <FileText className="h-4 w-4" /> Buat Faktur Supplier
              </Button>
            )}
          />
          <div className="max-w-xs p-5">
            <Field label="No. Dokumen Supplier">
              <Input value={supplierDocumentNo} onChange={(e) => setSupplierDocumentNo(e.target.value)} placeholder="opsional, mis. nomor surat jalan/faktur" />
            </Field>
          </div>
        </Card>
      )}

      <Card>
        <CardHeader title="Goods Receipt (Penerimaan Barang)" />
        {data.goodsReceipts.length === 0 ? (
          <EmptyState title="Belum ada penerimaan" description="Penerimaan barang akan muncul di sini setelah order dikonfirmasi dan diterima." />
        ) : (
          <Table>
            <THead>
              <TR><TH>Kode</TH><TH>Tanggal Terima</TH><TH>Status</TH><TH>Item</TH></TR>
            </THead>
            <TBody>
              {data.goodsReceipts.map((gr) => (
                <TR key={gr.id}>
                  <TD className="font-medium text-slate-900 dark:text-slate-100">{gr.code}</TD>
                  <TD>{formatDate(gr.receivedDate)}</TD>
                  <TD><Badge status={gr.status}>{statusLabel(gr.status)}</Badge></TD>
                  <TD>
                    <span className="text-xs text-slate-600 dark:text-slate-400">
                      {gr.items.map((g) => `${g.product.code} ×${formatNumber(g.qty)}`).join(', ')}
                    </span>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>

      <Card>
        <CardHeader title="Faktur Supplier" subtitle="Tagihan supplier terkait order ini" />
        {data.supplierInvoices.length === 0 ? (
          <EmptyState title="Belum ada faktur" description="Faktur supplier akan muncul di sini setelah dibuat dari barang diterima." />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Kode</TH><TH>Tanggal</TH><TH>Jatuh Tempo</TH><TH>Status</TH>
                <TH className="text-right">Total</TH><TH className="text-right">Dibayar</TH><TH className="text-right">Outstanding</TH>
              </TR>
            </THead>
            <TBody>
              {data.supplierInvoices.map((inv) => {
                const outstanding = Math.max(0, (Number(inv.total) || 0) - (Number(inv.paidAmount) || 0))
                return (
                  <TR key={inv.id}>
                    <TD className="font-medium text-slate-900 dark:text-slate-100">{inv.code}</TD>
                    <TD>{formatDate(inv.invoiceDate)}</TD>
                    <TD>{formatDate(inv.dueDate)}</TD>
                    <TD><Badge status={inv.status}>{statusLabel(inv.status)}</Badge></TD>
                    <TD className="text-right tabular-nums">{formatRupiah(inv.total)}</TD>
                    <TD className="text-right tabular-nums">{formatRupiah(inv.paidAmount)}</TD>
                    <TD className="text-right font-medium tabular-nums">{formatRupiah(outstanding)}</TD>
                  </TR>
                )
              })}
            </TBody>
          </Table>
        )}
      </Card>

      {data.notes && (
        <Card>
          <CardHeader title="Catatan" />
          <div className="p-5 text-sm text-slate-600 dark:text-slate-400">{data.notes}</div>
        </Card>
      )}
    </div>
  )
}

function InfoRow({ label, value }: { label: string; value: string | number | ReactNode }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-slate-500 dark:text-slate-400">{label}</dt>
      <dd className="text-right font-medium text-slate-800 dark:text-slate-200">{value}</dd>
    </div>
  )
}
