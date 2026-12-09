const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

if (process.env.E2E_REQUIRE_LIVE_DB === '1' && !testDatabaseUrl) {
  throw new Error(
    'TEST_DATABASE_URL is required for test:e2e:live. Set it to a dedicated Neon test branch URL in backend/.env.test.',
  );
}

if (testDatabaseUrl) {
  process.env.DATABASE_URL = testDatabaseUrl;
}
