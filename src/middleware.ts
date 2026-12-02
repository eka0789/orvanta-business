import { NextRequest, NextResponse } from 'next/server'

/**
 * Edge middleware: security headers + optimistic auth redirect.
 * Real authentication/authorization is enforced server-side in route handlers
 * (this only checks cookie presence to avoid flashing protected pages).
 */
const PROTECTED_PREFIXES = [
  '/',
  '/ai',
  '/approvals',
  '/bank-reconciliation',
  '/billing',
  '/budgets',
  '/customers',
  '/documents',
  '/expenses',
  '/finance',
  '/fixed-assets',
  '/hr',
  '/inventory',
  '/leads',
  '/platform',
  '/products',
  '/purchases',
  '/quotations',
  '/sales',
  '/settings',
  '/suppliers',
]

const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ')

export function middleware(req: NextRequest) {
  const { pathname, searchParams } = req.nextUrl

  if ((pathname === '/login' || pathname === '/register') && req.cookies.has('businessos_session') && searchParams.get('expired') !== '1') {
    return NextResponse.redirect(new URL('/', req.url))
  }

  const isProtected = pathname === '/' || PROTECTED_PREFIXES.some((p) => p !== '/' && (pathname === p || pathname.startsWith(p + '/')))
  if (isProtected && !req.cookies.has('businessos_session')) {
    const login = new URL('/login', req.url)
    return NextResponse.redirect(login)
  }

  const res = NextResponse.next()
  res.headers.set('X-Frame-Options', 'DENY')
  res.headers.set('X-Content-Type-Options', 'nosniff')
  res.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin')
  res.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
  res.headers.set('Content-Security-Policy', CSP)
  if (req.nextUrl.protocol === 'https:') {
    res.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
  }
  return res
}

export const config = {
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico).*)'],
}
