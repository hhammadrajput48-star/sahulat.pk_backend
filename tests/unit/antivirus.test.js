import net from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';

// A tiny fake clamd that follows the real INSTREAM protocol. It "finds" a virus when the stream contains EICAR.
function fakeClamd({ mode = 'normal' } = {}) {
  const received = [];
  const server = net.createServer((socket) => {
    let data = Buffer.alloc(0);
    socket.on('data', (d) => {
      data = Buffer.concat([data, d]);
      const header = 'zINSTREAM\0';
      if (data.length < header.length || data.subarray(0, header.length).toString() !== header)
        return;
      let pos = header.length;
      const body = [];
      while (data.length >= pos + 4) {
        const len = data.readUInt32BE(pos);
        pos += 4;
        if (len === 0) {
          const content = Buffer.concat(body);
          received.push(content);
          if (mode === 'error') return socket.end('INSTREAM size limit exceeded. ERROR\0');
          return socket.end(
            content.includes('EICAR-STANDARD-ANTIVIRUS-TEST-FILE')
              ? 'stream: Win.Test.EICAR_HDB-1 FOUND\0'
              : 'stream: OK\0',
          );
        }
        if (data.length < pos + len) return;
        body.push(data.subarray(pos, pos + len));
        pos += len;
      }
    });
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, received })),
  );
}

async function loadScanner(port) {
  vi.resetModules();
  vi.stubEnv('VIRUS_SCAN', 'clamav');
  vi.stubEnv('CLAMAV_HOST', '127.0.0.1');
  vi.stubEnv('CLAMAV_PORT', String(port));
  return import('../../src/integrations/antivirus/index.js');
}

let open;
afterEach(() => {
  vi.unstubAllEnvs();
  open?.close();
  open = undefined;
});

describe('virus scanning (clamd INSTREAM)', () => {
  it('lets a clean file through, streaming every byte', async () => {
    const fake = await fakeClamd();
    open = fake.server;
    const { assertFileIsClean } = await loadScanner(fake.port);
    const big = Buffer.alloc(200_000, 7); // more than one 64 KB chunk
    await expect(assertFileIsClean(big)).resolves.toBeUndefined();
    expect(fake.received[0].equals(big)).toBe(true);
  });

  it('blocks an infected file with a clear 422', async () => {
    const fake = await fakeClamd();
    open = fake.server;
    const { assertFileIsClean } = await loadScanner(fake.port);
    const eicar = Buffer.from(
      'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*',
    );
    await expect(assertFileIsClean(eicar)).rejects.toMatchObject({ statusCode: 422 });
  });

  it('fails closed when the scanner answers with an error', async () => {
    const fake = await fakeClamd({ mode: 'error' });
    open = fake.server;
    const { assertFileIsClean } = await loadScanner(fake.port);
    await expect(assertFileIsClean(Buffer.from('hello'))).rejects.toMatchObject({
      statusCode: 503,
      code: 'VIRUS_SCAN_UNAVAILABLE',
    });
  });

  it('fails closed when the scanner cannot be reached', async () => {
    const { assertFileIsClean } = await loadScanner(1);
    await expect(assertFileIsClean(Buffer.from('hello'))).rejects.toMatchObject({
      statusCode: 503,
    });
  });

  it('does nothing when scanning is off', async () => {
    vi.resetModules();
    vi.stubEnv('VIRUS_SCAN', 'off');
    const { assertFileIsClean } = await import('../../src/integrations/antivirus/index.js');
    await expect(assertFileIsClean(Buffer.from('anything'))).resolves.toBeUndefined();
  });
});
