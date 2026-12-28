import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: ['**/dist/**', '**/.next/**', '**/coverage/**', '**/next-env.d.ts'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: { ...globals.node, ...globals.browser },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@onetickets/shared',
              importNames: ['calculatePricing'],
              message:
                'Prices are computed by the api (INV-10). Display the price the server returns.',
            },
          ],
          patterns: [
            {
              group: ['**/shared/src/pricing*', '**/shared/dist/pricing*'],
              message: 'Prices are computed by the api (INV-10).',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['packages/shared/src/pricing.ts', 'apps/api/src/modules/catalogue/pricing.ts'],
    rules: {
      'no-restricted-globals': [
        'error',
        ...['parseFloat', 'parseInt'].map((name) => ({
          name,
          message: 'Money is whole cents (INV-10).',
        })),
      ],
      'no-restricted-properties': [
        'error',
        ...['round', 'floor', 'ceil', 'trunc'].map((property) => ({
          object: 'Math',
          property,
          message: 'Round money with whole-number arithmetic (INV-10).',
        })),
        { property: 'toFixed', message: 'Format money with formatAud (INV-10).' },
      ],
    },
  },
);
