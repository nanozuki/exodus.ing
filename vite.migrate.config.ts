import { defineConfig } from 'vite';

export default defineConfig({
  ssr: { noExternal: true },
  build: {
    ssr: 'src/scripts/migrate.ts',
    outDir: 'build',
    emptyOutDir: false,
    sourcemap: true,
    rolldownOptions: {
      output: {
        entryFileNames: 'migrate.js',
      },
    },
  },
});
