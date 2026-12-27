import js from '@eslint/js';
import ts from 'typescript-eslint';
import globals from 'globals';

export default ts.config(
  { ignores: ['dist', '.output', '.wxt', '.claude', 'node_modules'] },
  js.configs.recommended,
  ...ts.configs.recommended,
  { files: ['tests/e2e/**'], languageOptions: { globals: { ...globals.node, ...globals.browser, chrome: 'readonly' } } },
);
