import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  base: '/regua/',
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['logo-regua.png', 'favicon.svg', '404.html'],
      manifest: {
        name: 'Régua — Finanças & Orçamento',
        short_name: 'Régua',
        description: 'Controle orçamentário, contas, fluxo de caixa e reembolsos.',
        start_url: '/regua/',
        scope: '/regua/',
        display: 'standalone',
        background_color: '#020617',
        theme_color: '#2dd4bf',
        lang: 'pt-BR',
        icons: [
          {
            src: 'logo-regua.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: 'logo-regua.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
        ],
      },
    }),
  ],
})