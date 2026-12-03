module.exports = {
  preset: 'jest-expo',
  setupFilesAfterEnv: ['<rootDir>/src/testSupport/nativeStorageSetup.ts'],
  testMatch: ['**/__tests__/**/*.test.ts?(x)'],
  modulePathIgnorePatterns: ['[/\\\\]\\.tmp-tests[/\\\\]', '[/\\\\]release[/\\\\]', '[/\\\\]vendor[/\\\\]decode-uri-component-compat[/\\\\]'],
  testPathIgnorePatterns: ['/node_modules/', '[/\\\\]\\.tmp-tests[/\\\\]', '[/\\\\]release[/\\\\]'],
  transformIgnorePatterns: require('jest-expo/jest-preset').transformIgnorePatterns.map((pattern) =>
    pattern.replace('(?!(.pnpm|', '(?!(upstream-uri-decoder|.pnpm|'),
  ),
};
