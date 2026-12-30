module.exports = {
  preset: 'jest-expo',
  setupFilesAfterEnv: ['<rootDir>/jest.setup.js'],
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?)|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|expo-router|standard-navigation|react-navigation|@react-navigation/.*|@unimodules/.*|unimodules|sentry-expo|native-base|react-native-svg|@sentry/.*|sanitize-html|htmlparser2|domhandler|domutils|dom-serializer|domelementtype|entities)',
  ],
  // Coverage is scoped to product code only. The previous '**/*' glob also
  // counted scripts, types, config, and test files, which diluted the number
  // and made any threshold meaningless. types/ and scripts/ are excluded by
  // the narrowed roots and listed explicitly so widening a root later does
  // not silently pull them back in.
  collectCoverageFrom: [
    'app/**/*.{ts,tsx,js,jsx}',
    'components/**/*.{ts,tsx,js,jsx}',
    'hooks/**/*.{ts,tsx,js,jsx}',
    'lib/**/*.{ts,tsx,js,jsx}',
    'screens/**/*.{ts,tsx,js,jsx}',
    'stores/**/*.{ts,tsx,js,jsx}',
    '!**/__tests__/**',
    '!**/*.{test,spec}.{ts,tsx,js,jsx}',
    '!**/*.d.ts',
    '!types/**',
    '!scripts/**',
    '!**/coverage/**',
    '!**/node_modules/**',
    '!**/.expo/**',
  ],
  coverageDirectory: 'coverage',
  // text-summary: readable total in the CI log.
  // json-summary: machine-readable baseline (coverage/coverage-summary.json)
  //   for ratcheting the thresholds below from real numbers.
  // lcov: coverage/lcov.info (+ HTML report) for editors and future
  //   coverage services.
  coverageReporters: ['text-summary', 'json-summary', 'lcov'],
  // Conservative floor, not a quality bar. The baseline is unmeasured and
  // the in-scope surface is large (app/ + components/ alone are ~140 files
  // with little direct test coverage), so a 20%+ gate could fail on day one
  // for pre-existing reasons and get deleted instead of ratcheted. This
  // floor only catches a collapse (e.g. coverage collection breaking or a
  // large untested drop). After the first CI run, read
  // coverage/coverage-summary.json from the uploaded artifact and raise each
  // number to roughly 2-5 points below the measured baseline, then keep
  // ratcheting up as tests are added. Thresholds only apply when coverage
  // is collected (npm run test:coverage / CI), not on plain `npm test`.
  coverageThreshold: {
    global: {
      lines: 10,
      statements: 10,
      functions: 10,
      branches: 5,
    },
  },
  moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx'],
  testMatch: ['**/__tests__/**/*.(test|spec).(ts|tsx|js|jsx)'],
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/$1',
  },
};
