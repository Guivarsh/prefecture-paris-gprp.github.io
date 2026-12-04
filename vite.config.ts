import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';
import { LOADER_CSS, loaderHtml } from './src/loader/loader';

// Site GitHub Pages d'organisation (<org>.github.io) : servi à la racine.
// VITE_BASE permet de surcharger si le site est publié dans un sous-chemin.
const base = process.env.VITE_BASE ?? '/';

export default defineConfig({
  base,
  plugins: [react(), {
    // Écran de chargement inséré dans index.html : visible avant le démarrage de l'application.
    name: 'ecran-de-chargement',
    transformIndexHtml: (html) => html.replace('<!--loader-css-->', `<style>${LOADER_CSS}</style>`).replace('<!--loader-->', loaderHtml(base, true)),
  }],
  build: {
    rollupOptions: {
      output: {
        // Le worker pdf.js est un module « .mjs » : publié en « .js » pour être
        // servi avec un type MIME JavaScript par tout hébergeur statique.
        assetFileNames: (info) => (info.names?.[0] ?? info.name ?? '').endsWith('.mjs') ? 'assets/[name]-[hash].js' : 'assets/[name]-[hash][extname]',
      },
    },
  },
  resolve: {
    alias: {
      '@shared': fileURLToPath(new URL('./supabase/functions/_shared', import.meta.url)),
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}', 'supabase/functions/_shared/**/*.test.ts'],
  },
});
