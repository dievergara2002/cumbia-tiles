import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url)));

export default defineConfig({
  // base './' permite que cada versión viva en su propia carpeta: /v/v1.2.0/
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(process.env.VITE_APP_VERSION || 'dev-' + pkg.version),
  },
  build: { target: 'es2020' },
});
