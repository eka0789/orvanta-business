'use client'

/**
 * Triggers an XLSX download via `/api/v1/exports/excel` so formula injection
 * sanitization and Excel sheet name limits are enforced server-side.
 */
export async function exportExcel(
  filename: string,
  sheetName: string,
  headers: string[],
  rows: (string | number | boolean | null | undefined)[][],
): Promise<void> {
  const safeRows = rows.map((row) =>
    row.map((cell) => {
      if (cell === undefined || cell === null) return null
      if (typeof cell === 'boolean') return cell ? 'Ya' : 'Tidak'
      return cell
    }),
  )

  const res = await fetch('/api/v1/exports/excel', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      filename,
      sheetName,
      headers,
      rows: safeRows,
    }),
  })

  if (!res.ok) {
    let message = 'Gagal mengekspor Excel'
    try {
      const json = (await res.json()) as { error?: { message?: string } }
      if (json.error?.message) message = json.error.message
    } catch {
      // ignore non-JSON body
    }
    throw new Error(message)
  }

  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}
