import { defineConfig } from 'vitest/config';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
  // The address of the site on GitHub Pages: https://mwmckenzie.github.io/hexagonal-waves/
  base: '/hexagonal-waves/',
  plugins: [vue()],
  worker: { format: 'es' },
  build: { target: 'es2022' },
  test: { include: ['tests/**/*.test.ts'] },
});
