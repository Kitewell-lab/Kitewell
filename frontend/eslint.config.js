import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import { defineConfig, globalIgnores } from 'eslint/config'
import { findImportFailures } from './scripts/importIntegrity.js'

const importIntegrityPlugin = {
  rules: {
    'no-unresolved-imports': {
      meta: {
        type: 'problem',
        docs: { description: 'reject relative imports that do not resolve to real exports' },
        schema: [],
      },
      create(context) {
        return {
          Program() {
            for (const failure of findImportFailures(context.filename)) {
              context.report({
                loc: { line: failure.line, column: 0 },
                message: failure.message,
              })
            }
          },
        }
      },
    },
  },
}

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{js,jsx}'],
    extends: [
      js.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    plugins: {
      'import-integrity': importIntegrityPlugin,
    },
    rules: {
      'import-integrity/no-unresolved-imports': 'error',
    },
    languageOptions: {
      globals: globals.browser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
  },
  {
    // Vitest runs in a Node environment (see vitest.config.js), so test files
    // may use Node globals such as Buffer.
    files: ['**/*.test.js'],
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
    },
  },
])
