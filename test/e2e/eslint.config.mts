import js from '@eslint/js'
import globals from 'globals'
import tseslint from 'typescript-eslint'

// Playwright suites and their page objects. ios/run.mts belongs to the root
// package (it imports mongodb and is run with the root's tsx), so it is linted
// and type-checked there.
export default tseslint.config(
    {
        ignores: ['node_modules', 'playwright-report', 'test-results', '.auth', 'ios/run.mts'],
    },
    js.configs.recommended,
    ...tseslint.configs.recommended,
    {
        files: ['**/*.ts', '**/*.mts'],
        languageOptions: {
            ecmaVersion: 2022,
            sourceType: 'module',
            globals: {...globals.node, ...globals.browser},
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
