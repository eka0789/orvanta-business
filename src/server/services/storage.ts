import { mkdir, readFile, writeFile } from 'fs/promises'
import path from 'path'
import { createHmac, createHash } from 'crypto'

export interface StorageProvider {
  name: string
  put(key: string, data: Buffer, contentType?: string): Promise<{ key: string; url: string }>
  get(key: string): Promise<Buffer>
}

function safeKey(raw: string): string {
  const cleaned = raw.replace(/\\/g, '/').replace(/\.\./g, '').replace(/\/+/g, '/').replace(/^\/+/, '')
  if (!cleaned) throw new Error('Invalid storage key')
  return cleaned
}

class LocalStorageProvider implements StorageProvider {
  name = 'LOCAL'
  private root: string
  constructor(rootDir = path.join(process.cwd(), 'data', 'uploads')) {
    this.root = rootDir
  }
  async put(key: string, data: Buffer) {
    const clean = safeKey(key)
    const full = path.join(this.root, clean)
    await mkdir(path.dirname(full), { recursive: true })
    await writeFile(full, data)
    return { key: clean, url: `file://${full}` }
  }
  async get(key: string) {
    const clean = safeKey(key)
    return readFile(path.join(this.root, clean))
  }
}

class S3StorageProvider implements StorageProvider {
  name = 'S3'
  private endpoint: string
  private bucket: string
  private accessKey: string
  private secretKey: string
  private region: string

  constructor() {
    this.endpoint = (process.env.S3_ENDPOINT ?? '').replace(/\/+$/, '')
    this.bucket = process.env.S3_BUCKET ?? ''
    this.accessKey = process.env.S3_ACCESS_KEY ?? ''
    this.secretKey = process.env.S3_SECRET_KEY ?? ''
    this.region = process.env.S3_REGION ?? 'auto'
  }

  private sign(method: string, key: string, payloadHash: string, amzDate: string, contentType: string) {
    const url = new URL(`${this.endpoint}/${this.bucket}/${key}`)
    const dateStamp = amzDate.slice(0, 8)
    const canonicalHeaders = `content-type:${contentType}\nhost:${url.host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`
    const signedHeaders = 'content-type;host;x-amz-content-sha256;x-amz-date'
    const canonicalRequest = [method, url.pathname, '', canonicalHeaders, signedHeaders, payloadHash].join('\n')
    const scope = `${dateStamp}/${this.region}/s3/aws4_request`
    const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, createHash('sha256').update(canonicalRequest).digest('hex')].join('\n')

    const hmac = (k: Buffer | string, v: string) => createHmac('sha256', k).update(v).digest()
    const kDate = hmac(`AWS4${this.secretKey}`, dateStamp)
    const kRegion = hmac(kDate, this.region)
    const kService = hmac(kRegion, 's3')
    const kSigning = hmac(kService, 'aws4_request')
    const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex')

    return {
      url: url.toString(),
      authorization: `AWS4-HMAC-SHA256 Credential=${this.accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    }
  }

  async put(key: string, data: Buffer, contentType = 'application/octet-stream') {
    const clean = safeKey(key)
    const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '')
    const payloadHash = createHash('sha256').update(data).digest('hex')
    const { url, authorization } = this.sign('PUT', clean, payloadHash, amzDate, contentType)
    const res = await fetch(url, {
      method: 'PUT',
      headers: {
        'Content-Type': contentType,
        'x-amz-content-sha256': payloadHash,
        'x-amz-date': amzDate,
        Authorization: authorization,
      },
      body: new Uint8Array(data),
    })
    if (!res.ok) throw new Error(`S3 PUT failed (${res.status})`)
    return { key: clean, url }
  }

  async get(key: string) {
    const clean = safeKey(key)
    const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '')
    const payloadHash = createHash('sha256').update('').digest('hex')
    const { url, authorization } = this.sign('GET', clean, payloadHash, amzDate, 'application/octet-stream')
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/octet-stream',
        'x-amz-content-sha256': payloadHash,
        'x-amz-date': amzDate,
        Authorization: authorization,
      },
    })
    if (!res.ok) throw new Error(`S3 GET failed (${res.status})`)
    return Buffer.from(await res.arrayBuffer())
  }
}

export function getStorageProvider(): StorageProvider {
  if (
    process.env.S3_ENDPOINT?.trim() &&
    process.env.S3_BUCKET?.trim() &&
    process.env.S3_ACCESS_KEY?.trim() &&
    process.env.S3_SECRET_KEY?.trim()
  ) {
    return new S3StorageProvider()
  }
  return new LocalStorageProvider()
}
