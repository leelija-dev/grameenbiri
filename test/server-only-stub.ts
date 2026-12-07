// Stand-in for the `server-only` marker package (aliased in vitest.config.mts
// and vitest.service.config.mts). That package exists to make an accidental
// client-side import fail at build time, which is meaningless inside a test
// process - the tests run in Node and are meant to import server modules.
export {};
