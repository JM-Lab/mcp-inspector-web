import js from '@eslint/js'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default [
  { ignores: ['dist/', '.claude/', 'demo/*.js', 'node_modules/', '.coverage/', 'src/**/*.d.ts'] },
  js.configs.recommended,
  {
    rules: {
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-var': 'error',
      'prefer-const': 'error',
      'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }],
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-regex-spaces': 'off',
      'id-length': ['error', { min: 2, properties: 'never', exceptions: ['i', 'j', 'h', '_'] }],
    },
  },
  {
    files: ['src/**/*.js'],
    languageOptions: { globals: globals.browser },
    rules: { 'no-restricted-properties': ['error', { object: 'URL', property: 'canParse', message: 'Safari 16 has none: use canParse of src/can-parse.js.' }] },
  },
  { files: ['scripts/**/*.js', 'bin/**/*.js', 'eslint.config.js'], languageOptions: { globals: globals.node } },
  {
    files: ['test/**/*.ts'],
    languageOptions: { parser: tseslint.parser, globals: { ...globals.node, ...globals.browser } },
    rules: { 'no-undef': 'off' },
  },
]
