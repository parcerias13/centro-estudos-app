import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  // Endereços antigos → separadores do menu "Pedidos" (corre antes do middleware,
  // que depois decide quem pode abrir /admin/pedidos: o professor não pode).
  async redirects() {
    return [
      { source: '/admin/alteracoes', destination: '/admin/pedidos?separador=explicacoes', permanent: false },
      { source: '/admin/fichas', destination: '/admin/pedidos?separador=fichas', permanent: false },
    ]
  },
  async headers() {
    return [
      // Link pessoal da ficha: nunca em cache.
      { source: '/ficha/:path*', headers: [{ key: 'Cache-Control', value: 'no-store' }] },
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'self'" },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
        ],
      },
    ]
  },
}

export default nextConfig
