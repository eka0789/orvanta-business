'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api, qs, type Pagination as ApiPagination } from '@/lib/api'
import { formatRupiah, formatNumber } from '@/lib/utils'
import { Button, Card, PageHeader, ErrorState, EmptyState, Toolbar, Table, THead, TH, TBody, TR, TD, Badge, TableSkeleton, Pagination, Input, Select, statusLabel } from '@/components/ui'
import { useToast } from '@/components/toast'
import { useConfirm } from '@/components/confirm'
import { Plus, Search } from 'lucide-react'

interface ProductRow {
  id: string; code: string; name: string; type: string; status: string
  barcode?: string | null; minStock: string; reorderPoint: string; defaultPrice: string
  category: { name: string } | null; baseUnit: { code: string }
}

export default function ProductsPage() {
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [type, setType] = useState('')
  const qc = useQueryClient()
  const toast = useToast()
  const confirm = useConfirm()

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['products', page, search, status, type],
    queryFn: () => api<{ items: ProductRow[]; pagination: ApiPagination }>(`/products${qs({ page, pageSize: 25, search: search || undefined, status: status || undefined, type: type || undefined })}`),
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api<{ deactivated?: boolean; deleted?: boolean }>(`/products/${id}`, { method: 'DELETE' }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['products'] })
      if (res.deactivated) {
        toast.success('Produk dinonaktifkan', 'Produk pernah dipakai transaksi sehingga dinonaktifkan, bukan dihapus.')
      } else {
        toast.success('Produk dihapus')
      }
    },
    onError: (e) => toast.error('Gagal menghapus produk', e.message),
  })

  const handleDelete = async (p: ProductRow) => {
    const res = await confirm({
      danger: true,
      title: 'Hapus produk?',
      message: 'Produk yang pernah dipakai transaksi akan dinonaktifkan, bukan dihapus.',
      confirmLabel: 'Hapus',
    })
    if (res === null) return
    deleteMutation.mutate(p.id)
  }

  const tableHead = (
    <THead>
      <TR>
        <TH>Kode / SKU</TH><TH>Nama</TH><TH>Kategori</TH><TH>Jenis</TH>
        <TH className="text-right">Harga Default</TH><TH className="text-right">Min Stock</TH><TH>Status</TH><TH />
      </TR>
    </THead>
  )

  return (
    <div>
      <PageHeader
        title="Products & Services"
        description="Master data produk, layanan, harga, dan batas stok"
        action={<Link href="/products/new"><Button><Plus className="h-4 w-4" /> Produk Baru</Button></Link>}
      />
      <Card>
        <Toolbar>
          <div className="relative flex-1 min-w-52">
            <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input placeholder="Cari kode, nama, barcode..." value={search} onChange={(e) => { setSearch(e.target.value); setPage(1) }} className="pl-8" />
          </div>
          <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1) }} className="w-36">
            <option value="">Semua status</option>
            <option value="ACTIVE">Aktif</option>
            <option value="INACTIVE">Nonaktif</option>
          </Select>
          <Select value={type} onChange={(e) => { setType(e.target.value); setPage(1) }} className="w-36">
            <option value="">Semua jenis</option>
            <option value="GOODS">Barang</option>
            <option value="SERVICE">Jasa</option>
          </Select>
        </Toolbar>

        {isLoading && (
          <Table minW={1050}>
            {tableHead}
            <TableSkeleton rows={8} cols={8} />
          </Table>
        )}
        {error && <ErrorState message={error.message} onRetry={refetch} />}
        {data && (data.items.length === 0
          ? <EmptyState title="Belum ada produk" description="Tambahkan produk pertama Anda untuk mulai bertransaksi." action={<Link href="/products/new"><Button size="sm">Tambah Produk</Button></Link>} />
          : (
            <>
              <Table minW={1050}>
                {tableHead}
                <TBody>
                  {data.items.map((p) => (
                    <TR key={p.id}>
                      <TD className="font-medium text-slate-900 dark:text-slate-100">
                        <Link href={`/products/${p.id}`} className="text-indigo-600 hover:underline dark:text-indigo-400">{p.code}</Link>
                      </TD>
                      <TD className="max-w-[280px]"><span className="line-clamp-2" title={p.name}>{p.name}</span></TD>
                      <TD>{p.category?.name ?? '—'}</TD>
                      <TD className="whitespace-nowrap"><Badge status={p.type === 'GOODS' ? 'ACTIVE' : 'DRAFT'}>{p.type === 'GOODS' ? 'Barang' : 'Jasa'}</Badge></TD>
                      <TD className="whitespace-nowrap text-right tabular-nums">{formatRupiah(p.defaultPrice)}</TD>
                      <TD className="whitespace-nowrap text-right tabular-nums">{formatNumber(p.minStock)} {p.baseUnit.code}</TD>
                      <TD className="whitespace-nowrap"><Badge status={p.status}>{statusLabel(p.status)}</Badge></TD>
                      <TD className="whitespace-nowrap text-right">
                        <Button
                          variant="ghost" size="sm"
                          onClick={() => handleDelete(p)}
                          loading={deleteMutation.isPending && deleteMutation.variables === p.id}
                        >
                          Hapus
                        </Button>
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
              <Pagination
                page={page}
                pageSize={data.pagination.pageSize}
                total={data.pagination.total}
                onPageChange={setPage}
              />
            </>
          ))}
      </Card>
    </div>
  )
}
