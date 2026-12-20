/**
 * Lint rules for the slop gate (`pnpm slop`, AGENTS.md). Run through the gate,
 * which holds only what a change adds: linting the whole repo reports known debt.
 */
import tsPlugin from '@typescript-eslint/eslint-plugin';
import tsParser from '@typescript-eslint/parser';
import sonarjs from 'eslint-plugin-sonarjs';
import svelte from 'eslint-plugin-svelte';
import svelteParser from 'svelte-eslint-parser';
import { LAYERS, SOURCE_LIMITS, TEST_LIMITS } from './scripts/slop/limits.mjs';
import wubl from './scripts/slop/rules.mjs';

const CODE = ['**/*.{ts,tsx,js,mjs,cjs,svelte}'];
const TESTS = ['**/test/**', 'tests/**', '**/*.test.ts', '**/bench/**'];
const counted = (max) => ['error', { max, skipBlankLines: true, skipComments: true }];

const sizeRules = (limits) => ({
  'max-lines': counted(limits.fileLines),
  'max-lines-per-function': counted(limits.functionLines),
  complexity: ['error', limits.complexity],
  'max-depth': ['error', limits.depth],
  'max-params': ['error', limits.params],
  'max-nested-callbacks': ['error', limits.callbacks],
  'sonarjs/cognitive-complexity': ['error', limits.cognitive],
});

const honestyRules = {
  eqeqeq: ['error', 'always', { null: 'ignore' }],
  'no-empty': 'error',
  'no-eval': 'error',
  'no-unreachable': 'error',
  'no-useless-catch': 'error',
  'no-useless-return': 'error',
  'no-var': 'error',
  'prefer-const': ['error', { destructuring: 'all' }],
  'wubl/silent-catch': 'error',
  '@typescript-eslint/ban-ts-comment': ['error', { 'ts-expect-error': 'allow-with-description', minimumDescriptionLength: 10 }],
  '@typescript-eslint/no-explicit-any': 'error',
  '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none', ignoreRestSiblings: true }],
  'sonarjs/no-all-duplicated-branches': 'error',
  'sonarjs/no-collapsible-if': 'error',
  'sonarjs/no-commented-code': 'error',
  'sonarjs/no-identical-expressions': 'error',
  'sonarjs/no-identical-functions': ['error', 5],
  'sonarjs/no-redundant-boolean': 'error',
  'sonarjs/prefer-immediate-return': 'error',
};

/** `self` in a worker is the exception: TypeScript's DOM types have no other way to say it. */
const doubleCast = {
  selector: 'TSAsExpression > TSAsExpression.expression[typeAnnotation.type="TSUnknownKeyword"]:not([expression.name=/^(self|globalThis)$/])',
  message: '"as unknown as T" switches the type checker off. Narrow with a guard, or fix the type at its source.',
};
const focusedTest = {
  selector: 'MemberExpression[object.name=/^(it|test|describe)$/][property.name=/^(only|skip|todo)$/]',
  message: 'A focused or skipped test passes CI without testing anything. Fix it or delete it.',
};

const layerPattern = (allowed) => ({
  regex: `^@wubl/(?!(${allowed.join('|') || '$.'})(/|$))`,
  message: `This package may import only ${allowed.map((name) => `@wubl/${name}`).join(', ') || 'no other @wubl package'} (LAYERS in scripts/slop/limits.mjs).`,
});
const reachAcross = {
  regex: '^(\\.\\./)+(packages|apps|devices)/',
  message: 'Import another package by its @wubl name, through its exports.',
};
const importRules = (...patterns) => ({ 'no-restricted-imports': ['error', { patterns: [reachAcross, ...patterns] }] });

const layers = Object.entries(LAYERS).map(([dir, allowed]) => ({
  files: [`${dir}/src/**`],
  ignores: TESTS,
  rules: importRules(layerPattern(allowed)),
}));

const studioLayer = layerPattern(LAYERS['apps/studio']);
const noUi = { regex: '^(\\.\\./)+ui/|^\\./ui/', message: 'Logic must not import views. Move what you need out of ui/ and let both sides import it.' };
const pureOnly = {
  regex: '^(\\.\\./)+(state\\.svelte|agent/|nostr/|sound/|audio/|settings/)',
  message: 'music/ and analysis/ are pure: take data as arguments, so tests and the agent can call them without a studio.',
};

const deterministic = {
  'no-restricted-properties': ['error',
    { object: 'Math', property: 'random', message: 'Same song, same bytes (DESIGN.md rule 7): use seeded noise.' },
    { object: 'Date', property: 'now', message: 'Time belongs to the shell (DESIGN.md rule 1): use the sample time you are given.' }],
};
const guestsOnly = ['fetch', 'WebSocket', 'XMLHttpRequest', 'localStorage', 'sessionStorage', 'indexedDB']
  .map((name) => ({ name, message: 'Devices are sandboxed guests that speak only NAP-INC (DESIGN.md rule 2).' }));

export default [
  { ignores: ['**/dist/**', '**/dist-site/**', '**/generated/**', '**/target/**', '**/.vitepress/cache/**', 'docs/**'] },
  // No inline switches: a rule that is wrong is changed here, where a reviewer sees it.
  { linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'off' } },
  { files: CODE, plugins: { '@typescript-eslint': tsPlugin, sonarjs, svelte, wubl } },
  { files: ['**/*.{ts,tsx,js,mjs,cjs}'], languageOptions: { parser: tsParser, parserOptions: { ecmaFeatures: { jsx: true } } } },
  { files: ['**/*.ts'], languageOptions: { parserOptions: { ecmaFeatures: { jsx: false } } } },
  { files: ['**/*.svelte'], languageOptions: { parser: svelteParser, parserOptions: { parser: tsParser } }, rules: { 'svelte/no-at-html-tags': 'error' } },
  { files: CODE, rules: { ...sizeRules(SOURCE_LIMITS), ...honestyRules, 'no-restricted-syntax': ['error', doubleCast] } },
  // The core rule does not know that `let { x } = $props()` is how Svelte spells it.
  { files: ['**/*.svelte'], rules: { 'prefer-const': 'off', 'svelte/prefer-const': ['error', { destructuring: 'all' }] } },
  ...layers,
  { files: ['apps/studio/src/**'], ignores: [...TESTS, 'apps/studio/src/ui/**', 'apps/studio/src/main.ts'], rules: importRules(studioLayer, noUi) },
  { files: ['apps/studio/src/{music,analysis}/**'], rules: importRules(studioLayer, noUi, pureOnly) },
  { files: ['devices/*/src/**', 'packages/{engine,worklet}/src/**'], rules: deterministic },
  { files: ['devices/*/src/**'], rules: { 'no-restricted-globals': ['error', ...guestsOnly] } },
  { files: TESTS, rules: { ...sizeRules(TEST_LIMITS), 'no-restricted-syntax': ['error', focusedTest] } },
];
