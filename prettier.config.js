/** @type {import('prettier').Config} */
const config = {
  singleQuote: true,
  printWidth: 120,
  proseWrap: 'never',
  plugins: ['prettier-plugin-svelte', 'prettier-plugin-tailwindcss'],
  overrides: [{ files: '*.svelte', options: { parser: 'svelte' } }],
  tailwindStylesheet: './src/routes/layout.css',
  tailwindFunctions: ['cn'],
};

export default config;
