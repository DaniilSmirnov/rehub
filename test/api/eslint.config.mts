import js from '@eslint/js'
import globals from 'globals'
import tseslint from 'typescript-eslint'

// API suites and their helpers. generated/ is written by openapi-typescript.
export default tseslint.config(
    {
        ignores: ['node_modules', 'playwright-report', 'test-results', 'generated'],
    },
    js.configs.recommended,
    ...tseslint.configs.recommended,
    {
        files: ['**/*.ts', '**/*.mts'],
        languageOptions: {
            ecmaVersion: 2022,
            sourceType: 'module',
            globals: globals.node,
        },
        linterOptions: {
            reportUnusedDisableDirectives: true,
        },
        rules: {
            '@typescript-eslint/no-explicit-any': 'error',
            '@typescript-eslint/ban-ts-comment': ['error', {'ts-expect-error': 'allow-with-description'}],
            '@typescript-eslint/no-unused-vars': ['error', {argsIgnorePattern: '^_', varsIgnorePattern: '^_'}],
            'no-console': 'off',
        },
    },
)
