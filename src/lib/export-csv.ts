'use client'

/** Netralisasi formula injection (=, +, -, @, tab, CR) sebelum diekspor ke Excel/CSV. */
export function sanitizeSpreadsheetCell(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return ''
  if (typeof v === 'number') return String(v)
  const s = String(v)
  if (/^[=+\-@\t\r]/.test(s)) return `'${s}`
  return s
}

/** Generate & unduh CSV (delimiter titik-koma, aman Excel id-ID, bebas formula injection). */
export function exportCsv(filename: string, headers: string[], rows: (string | number | null | undefined)[][]) {
  const esc = (v: string | number | null | undefined) => {
    const safe = sanitizeSpreadsheetCell(v)
    return `"${safe.replaceAll('"', '""')}"`
  }
  const csv = [headers.map(esc).join(';'), ...rows.map((r) => r.map(esc).join(';'))].join('\r\n')
  // BOM agar Excel mengenali UTF-8
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename.endsWith('.csv') ? filename : `${filename}.csv`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
