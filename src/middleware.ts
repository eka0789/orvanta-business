import { NextRequest, NextResponse } from 'next/server'

/**
 * Edge middleware: security headers + optimistic auth redirect.
 * Real authentication/authorization is enforced server-side in route handlers
 * (this only checks cookie presence to avoid flashing protected pages).
 */
const PROTECTED_PREFIXES = ['/', '/products', '/inventory', '/sales', '/purchases', '/finance', '/customers', '/suppliers', '/approvals']

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl

  if (pathname === '/login' && req.cookies.has('businessos_session')) {
    return NextResponse.redirect(new URL('/', req.url))
  }

  const isProtected = pathname === '/' || PROTECTED_PREFIXES.some((p) => p !== '/' && pathname.startsWith(p))
  if (isProtected && !req.cookies.has('businessos_session')) {
    const login = new URL('/login', req.url)
    return NextResponse.redirect(login)
  }

  const res = NextResponse.next()
  res.headers.set('X-Frame-Options', 'DENY')
  res.headers.set('X-Content-Type-Options', 'nosniff')
  res.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin')
  res.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
  return res
}

export const config = {
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico).*)'],
}
