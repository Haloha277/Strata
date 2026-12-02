import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'node_modules/**/*', 'storage_vault/**/*', '.wrangler/**/*'],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
];
