import tseslint from 'typescript-eslint';

// The simulation core must stay headless and deterministic. See docs/CONTRACTS.md.
const CORE_BANNED_IMPORTS = {
  paths: [
    { name: 'pixi.js', message: 'src/core is headless: no rendering imports.' },
    { name: 'preact', message: 'src/core is headless: no UI imports.' },
  ],
  patterns: [
    { group: ['@preact/*', 'preact/*'], message: 'src/core is headless: no UI imports.' },
    {
      group: ['**/render/**', '**/ui/**', '**/scenes/**', '**/app/**', '**/input/**'],
      message: 'src/core may only import from src/core and src/data.',
    },
  ],
};

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**', 'release/**'] },
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  {
    // The simulation core and the career model are both headless and deterministic.
    files: ['src/core/**/*.ts', 'src/career/**/*.ts'],
    ignores: ['src/core/**/*.test.ts', 'src/career/**/*.test.ts', 'src/career/scenes/**'],
    rules: {
      'no-restricted-imports': ['error', CORE_BANNED_IMPORTS],
      'no-restricted-globals': [
        'error',
        { name: 'window', message: 'src/core is headless.' },
        { name: 'document', message: 'src/core is headless.' },
        { name: 'performance', message: 'src/core is deterministic: time comes from world.state.ut.' },
      ],
      'no-restricted-properties': [
        'error',
        { object: 'Math', property: 'random', message: 'src/core is deterministic: use a seeded generator.' },
        { object: 'Date', property: 'now', message: 'src/core is deterministic: time comes from world.state.ut.' },
      ],
    },
  },
);
