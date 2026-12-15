import fs from 'node:fs';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

// One real temporary MongoDB (single-node replica set, so transactions work) for the whole test run.
// The first run downloads the MongoDB binary once and caches it; each test file then uses its own
// throw-away database on this server.
let server;

export async function setup({ provide }) {
  fs.rmSync('./storage-test', { recursive: true, force: true });
  server = await MongoMemoryReplSet.create({
    replSet: { count: 1 },
    instanceOpts: [{ launchTimeout: 120_000 }],
  });
  provide('mongoUri', server.getUri());
}

export async function teardown() {
  await server?.stop();
  fs.rmSync('./storage-test', { recursive: true, force: true });
}
