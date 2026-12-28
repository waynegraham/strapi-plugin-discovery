import tseslint from 'typescript-eslint';

export default [
  { ignores: ['.local/**', 'data/**', '**/dist/**', '**/build/**', '**/.strapi/**', '.tools/**', '**/.cache/**', '**/.tmp/**'] },
  ...tseslint.configs.recommended,
  { files: ['examples/strapi/**/*.js', 'tests/compat/register.cjs'], rules: { '@typescript-eslint/no-require-imports': 'off' } },
];
