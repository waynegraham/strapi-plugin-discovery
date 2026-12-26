import tseslint from 'typescript-eslint';

export default [
  { ignores: ['**/dist/**', '**/build/**', '**/.strapi/**', '.tools/**', '**/.cache/**', '**/.tmp/**'] },
  ...tseslint.configs.recommended,
  { files: ['examples/strapi/**/*.js'], rules: { '@typescript-eslint/no-require-imports': 'off' } },
];
