'use client'

import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { formatRupiah, formatNumber, formatDate } from '@/lib/utils'
import { useCan } from '@/lib/session'
import { useToast } from '@/components/toast'
import { useConfirm } from '@/components/confirm'
import { Button, Card, CardHeader, PageHeader, LoadingState, ErrorState, Badge, Field, Input, Table, THead, TH, TBody, TR, TD, EmptyState, statusLabel } from '@/components/ui'
import { Check, Truck, FileText, XCircle, Printer } from 'lucide-react'

interface SOItem {
  id: string; qty: string; deliveredQty: string
  price: string; discountPercent: string; taxRatePercent: string
  subtotal: string; total: string
  product: { code: string; name: string }
}

interface SODelivery {
  id: string; code: string; status: string; deliveryDate: string; driver?: string | null
  items: { qty: string; product: { code: string } }[]
}

interface SOInvoice {
  id: string; code: string; status: string; total: string; paidAmount: string
  invoiceDate: string; dueDate: string
}

interface SODetail {
  id: string; code: string; orderDate: string; status: string; paymentType: string; notes: string | null
  subtotal: string; taxAmount: string; total: string
  customer: { code: string; name: string; paymentTermDays: number }
  warehouse: { code: string; name: string }
  items: SOItem[]
  deliveries: SODelivery[]
  invoices: SOInvoice[]
}

interface ActionResult {
  code?: string
  deliveryOrder?: { code: string }
}

type ActionInput =
  | { action: 'confirm' }
  | { action: 'deliver'; deliveryLines: { salesOrderItemId: string; qty: number }[]; driver?: string }
  | { action: 'invoice' }
  | { action: 'cancel' }

function outstandingOf(item: SOItem): number {
  return Number(item.qty) - Number(item.deliveredQty)
}

/** Nilai baris yang dikirim — mirror computeItemTotals server: qty×harga setelah disc, lalu + pajak (2dp). */
function deliverLineTotal(item: SOItem, qty: number): number {
  const subtotal = Math.round(qty * Number(item.price) * (1 - (Number(item.discountPercent) || 0) / 100) * 100) / 100
  const tax = Math.round(subtotal * ((Number(item.taxRatePercent) || 0) / 100) * 100) / 100
  return subtotal + tax
}

export default function SalesOrderDetailPage() {
  const { id } = useParams<{ id: string }>()
  const qc = useQueryClient()
  const can = useCan()
  const toast = useToast()
  const confirm = useConfirm()

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['sales-order', id],
    queryFn: () => api<SODetail>(`/sales/orders/${id}`),
  })

  const [deliveryQtys, setDeliveryQtys] = useState<Record<string, string>>({})
  const [driver, setDriver] = useState('')
  const [deliverError, setDeliverError] = useState<string | null>(null)
  const [invoiceCreated, setInvoiceCreated] = useState<string | null>(null)

  const runAction = useMutation({
    mutationFn: (input: ActionInput) => api<ActionResult>(`/sales/orders/${id}`, { method: 'POST', body: JSON.stringify(input) }),
    onMutate: (input) => {
      setDeliverError(null)
      if (input.action !== 'invoice') setInvoiceCreated(null)
    },
    onSuccess: (result, input) => {
      qc.invalidateQueries({ queryKey: ['sales-order', id] })
      if (input.action === 'deliver') setDeliveryQtys({})
      if (input.action === 'confirm') toast.success('Order dikonfirmasi', 'Stok telah direservasi.')
      else if (input.action === 'deliver') toast.success('DO terposting', result.deliveryOrder?.code)
      else if (input.action === 'invoice') {
        setInvoiceCreated(result.code ?? '')
        toast.success('Faktur dibuat', result.code)
      } else toast.success('Order dibatalkan', data?.code)
    },
    onError: (e) => toast.error('Aksi gagal', e.message),
  })

  if (isLoading) return <LoadingState />
  if (error || !data) return <ErrorState message={error?.message} onRetry={refetch} />

  const status = data.status
  const deliverable = status === 'CONFIRMED' || status === 'PARTIALLY_DELIVERED'
  const openItems = data.items.filter((it) => outstandingOf(it) > 0)

  const deliverQtyOf = (it: SOItem) => Number(deliveryQtys[it.id] ?? String(outstandingOf(it))) || 0
  const deliverLines = openItems
    .map((it) => ({ salesOrderItemId: it.id, qty: deliverQtyOf(it) }))
    .filter((l) => l.qty > 0)
  const deliverInputsValid = openItems.length > 0 && openItems.every((it) => deliverQtyOf(it) >= 1)

  const handleConfirm = async () => {
    const ok = await confirm({ title: 'Konfirmasi order ini?', message: 'Stok akan direservasi untuk order.', confirmLabel: 'Konfirmasi' })
    if (ok === null) return
    runAction.mutate({ action: 'confirm' })
  }

  const handleInvoice = async () => {
    const ok = await confirm({ title: 'Buat faktur?', message: 'Faktur dibuat untuk semua barang yang sudah dikirim.', confirmLabel: 'Buat Faktur' })
    if (ok === null) return
    runAction.mutate({ action: 'invoice' })
  }

  const handleCancel = async () => {
    const ok = await confirm({
      title: `Batalkan order ${data.code}?`,
      message: 'Reservasi stok akan dilepas dan order tidak bisa diproses lagi.',
      confirmLabel: 'Batalkan Order',
      danger: true,
    })
    if (ok === null) return
    runAction.mutate({ action: 'cancel' })
  }

  const submitDeliver = async () => {
    if (!deliverInputsValid || deliverLines.length === 0) {
      setDeliverError('Isi qty pengiriman minimal 1 untuk semua baris.')
      return
    }
    const ok = await confirm({
      title: 'Posting surat jalan?',
      message: `Buat surat jalan untuk ${deliverLines.length} baris? Stok akan dikurangi dan HPP dijurnal.`,
      confirmLabel: 'Kirim',
    })
    if (ok === null) return
    runAction.mutate({ action: 'deliver', deliveryLines: deliverLines, driver: driver.trim() || undefined })
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={data.code}
        description={`${data.customer.name} • ${data.warehouse.code} • ${formatDate(data.orderDate)} • ${data.paymentType === 'CASH' ? 'Tunai' : 'Kredit'}`}
        action={(
          <>
            <Badge status={status}>{statusLabel(status)}</Badge>
            <Button variant="outline" size="sm" className="no-print" onClick={() => window.print()}>
              <Printer className="h-4 w-4" /> Cetak / PDF
            </Button>
            {status === 'DRAFT' && can('sales.order.update') && (
              <Button
                size="sm" loading={runAction.isPending && runAction.variables?.action === 'confirm'}
                onClick={() => void handleConfirm()}
              >
                <Check className="h-4 w-4" /> Konfirmasi & Reservasi Stok
              </Button>
            )}
            {(status === 'PARTIALLY_DELIVERED' || status === 'COMPLETED') && can('sales.invoice.post') && (
              <Button
                size="sm" loading={runAction.isPending && runAction.variables?.action === 'invoice'}
                onClick={() => void handleInvoice()}
              >
                <FileText className="h-4 w-4" /> Buat Faktur
              </Button>
            )}
            {status !== 'COMPLETED' && status !== 'CANCELLED' && can('sales.order.update') && (
              <Button
                variant="danger" size="sm" loading={runAction.isPending && runAction.variables?.action === 'cancel'}
                onClick={() => void handleCancel()}
              >
                <XCircle className="h-4 w-4" /> Batalkan
              </Button>
            )}
          </>
        )}
      />

      {deliverError && (
        <div className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:bg-rose-950 dark:text-rose-300">{deliverError}</div>
      )}

      {invoiceCreated && (
        <Card className="border-emerald-300 dark:border-emerald-800">
          <div className="flex flex-wrap items-center justify-between gap-3 p-5">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-100 dark:bg-emerald-950">
                <Check className="h-4.5 w-4.5 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div>
                <p className="text-sm font-semibold text-slate-900 dark:text-white">Faktur {invoiceCreated} berhasil dibuat</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">Lacak status pembayaran di halaman Invoices.</p>
              </div>
            </div>
            <Link href="/sales/invoices"><Button size="sm" variant="outline">Lihat Invoices</Button></Link>
          </div>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader title="Pelanggan" />
          <dl className="space-y-2.5 p-5 text-sm">
            <InfoRow label="Nama" value={data.customer.name} />
            <InfoRow label="Kode" value={data.customer.code} />
            <InfoRow label="Termin pembayaran" value={data.customer.paymentTermDays > 0 ? `${data.customer.paymentTermDays} hari` : 'Cash / 0 hari'} />
          </dl>
        </Card>
        <Card>
          <CardHeader title="Gudang" />
          <dl className="space-y-2.5 p-5 text-sm">
            <InfoRow label="Kode" value={data.warehouse.code} />
            <InfoRow label="Nama" value={data.warehouse.name} />
            <InfoRow label="Tanggal order" value={formatDate(data.orderDate)} />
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
        <CardHeader title="Item Order" subtitle="Progres pengiriman per baris (Qty vs Terkirim)" />
        <Table>
          <THead>
            <TR>
              <TH>Produk</TH>
              <TH className="text-right">Qty</TH>
              <TH className="text-right">Terkirim</TH>
              <TH className="text-right">Outstanding</TH>
              <TH className="text-right">Harga</TH>
              <TH className="text-right">Disc %</TH>
              <TH className="text-right">Pajak %</TH>
              <TH className="text-right">Subtotal</TH>
              <TH className="text-right">Total</TH>
            </TR>
          </THead>
          <TBody>
            {data.items.map((it) => {
              const outstanding = outstandingOf(it)
              return (
                <TR key={it.id}>
                  <TD>
                    <span className="font-medium text-slate-800 dark:text-slate-200">{it.product.name}</span>
                    <span className="ml-1.5 text-xs text-slate-400">{it.product.code}</span>
                  </TD>
                  <TD className="text-right tabular-nums">{formatNumber(it.qty)}</TD>
                  <TD className="text-right tabular-nums text-indigo-600 dark:text-indigo-400">{formatNumber(it.deliveredQty)}</TD>
                  <TD className="text-right tabular-nums font-medium">{formatNumber(outstanding)}</TD>
                  <TD className="text-right tabular-nums">{formatRupiah(it.price)}</TD>
                  <TD className="text-right tabular-nums">{formatNumber(it.discountPercent)}</TD>
                  <TD className="text-right tabular-nums">{formatNumber(it.taxRatePercent)}</TD>
                  <TD className="text-right tabular-nums">{formatRupiah(it.subtotal)}</TD>
                  <TD className="text-right tabular-nums font-medium">{formatRupiah(it.total)}</TD>
                </TR>
              )
            })}
          </TBody>
        </Table>
        {data.notes && (
          <div className="border-t border-slate-100 p-5 text-sm text-slate-600 dark:border-slate-800 dark:text-slate-400">
            <p className="mb-1 text-xs font-medium uppercase text-slate-400">Catatan</p>
            {data.notes}
          </div>
        )}
      </Card>

      {deliverable && can('sales.delivery.post') && (
        <Card>
          <CardHeader
            title="Catat Pengiriman"
            subtitle="Qty terisi otomatis dengan sisa order; ubah bila mengirim sebagian"
            action={(
              <Button
                size="sm"
                disabled={!deliverInputsValid}
                loading={runAction.isPending && runAction.variables?.action === 'deliver'}
                onClick={() => void submitDeliver()}
              >
                <Truck className="h-4 w-4" /> Kirim
              </Button>
            )}
          />
          {openItems.length === 0 ? (
            <EmptyState title="Tidak ada sisa order" description="Semua baris sudah terkirim." />
          ) : (
            <div className="space-y-4 p-5">
              <div className="space-y-3">
                {openItems.map((it) => (
                  <div key={it.id} className="flex flex-wrap items-end gap-3">
                    <div className="min-w-48 flex-1">
                      <p className="text-sm font-medium text-slate-800 dark:text-slate-200">{it.product.name}</p>
                      <p className="text-xs text-slate-400">
                        {it.product.code} • sisa {formatNumber(outstandingOf(it))}
                      </p>
                    </div>
                    <div className="w-28">
                      <Field label="Qty kirim">
                        <Input
                          type="number" min="0" max={outstandingOf(it)} step="1"
                          value={deliveryQtys[it.id] ?? String(outstandingOf(it))}
                          onChange={(e) => setDeliveryQtys((m) => ({ ...m, [it.id]: e.target.value }))}
                        />
                      </Field>
                    </div>
                    <div className="w-36 text-right">
                      <p className="mb-1.5 text-xs font-medium text-slate-600 dark:text-slate-400">Total baris</p>
                      <p className="text-sm font-medium tabular-nums text-slate-800 dark:text-slate-200">
                        {formatRupiah(deliverLineTotal(it, deliverQtyOf(it)))}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
              <div className="max-w-xs">
                <Field label="Sopir / Pengemudi">
                  <Input value={driver} onChange={(e) => setDriver(e.target.value)} placeholder="opsional" />
                </Field>
              </div>
            </div>
          )}
        </Card>
      )}

      <Card>
        <CardHeader title="Surat Jalan (Delivery Orders)" />
        {data.deliveries.length === 0 ? (
          <EmptyState title="Belum ada pengiriman" description="Pengiriman akan muncul di sini setelah order dikonfirmasi dan dikirim." />
        ) : (
          <Table>
            <THead>
              <TR><TH>Kode</TH><TH>Tanggal</TH><TH>Status</TH><TH>Sopir</TH><TH>Baris</TH></TR>
            </THead>
            <TBody>
              {data.deliveries.map((d) => (
                <TR key={d.id}>
                  <TD className="font-medium text-slate-900 dark:text-slate-100">{d.code}</TD>
                  <TD>{formatDate(d.deliveryDate)}</TD>
                  <TD><Badge status={d.status}>{statusLabel(d.status)}</Badge></TD>
                  <TD>{d.driver ?? '—'}</TD>
                  <TD className="text-xs text-slate-500 dark:text-slate-400">
                    {d.items.map((di, i) => `${i > 0 ? ', ' : ''}${formatNumber(di.qty)} x ${di.product.code}`)}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>

      <Card>
        <CardHeader title="Faktur (Invoices)" />
        {data.invoices.length === 0 ? (
          <EmptyState title="Belum ada faktur" description="Faktur dapat dibuat setelah pengiriman dimulai." />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Kode</TH><TH>Tanggal</TH><TH>Jatuh Tempo</TH><TH>Status</TH>
                <TH className="text-right">Total</TH><TH className="text-right">Dibayar</TH>
              </TR>
            </THead>
            <TBody>
              {data.invoices.map((inv) => (
                <TR key={inv.id}>
                  <TD className="font-medium text-slate-900 dark:text-slate-100">{inv.code}</TD>
                  <TD>{formatDate(inv.invoiceDate)}</TD>
                  <TD>{formatDate(inv.dueDate)}</TD>
                  <TD><Badge status={inv.status}>{statusLabel(inv.status)}</Badge></TD>
                  <TD className="text-right tabular-nums">{formatRupiah(inv.total)}</TD>
                  <TD className="text-right tabular-nums">{formatRupiah(inv.paidAmount)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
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
