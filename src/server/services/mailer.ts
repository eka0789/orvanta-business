/**
 * Mailer abstraction (FR-001): CONSOLE provider untuk dev (link tercetak di log,
 * dikembalikan ke pemanggil saat non-production), SMTP/Gateway tinggal tambah implementasi.
 * Tidak ada credential di repo.
 */
export interface Mailer {
  name: string
  send(to: string, subject: string, body: string): Promise<{ delivered: boolean; devToken?: string }>
}

class ConsoleMailer implements Mailer {
  name = 'CONSOLE'
  async send(to: string, subject: string, body: string) {
    console.log(`[mailer:CONSOLE] to=${to} subject="${subject}"\n${body}`)
    return { delivered: true }
  }
}

const mailers: Record<string, Mailer> = { CONSOLE: new ConsoleMailer() }

export function getMailer(): Mailer {
  return mailers[process.env.MAILER ?? 'CONSOLE'] ?? mailers.CONSOLE
}
