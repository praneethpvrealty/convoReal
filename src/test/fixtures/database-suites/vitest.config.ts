import root from '../../../../vitest.config';

const config = {
  ...root,
  test: {
    ...root.test,
    include: [
      ...root.test!.include!,
      'src/test/fixtures/database-suites/*.fixture.ts',
    ],
  },
};

export default config;
