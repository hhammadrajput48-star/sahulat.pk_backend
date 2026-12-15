import net from 'node:net';

const CHUNK = 64 * 1024;

// Streams a buffer to a clamd daemon with the INSTREAM command and returns the verdict.
// Protocol: "zINSTREAM\0", then [4-byte big-endian length][data] chunks, then a zero-length chunk;
// the answer is "stream: OK", "stream: <Signature> FOUND" or "... ERROR", terminated by a NUL byte.
export function scanWithClamd(buffer, { host, port, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    const chunks = [];
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      fn(value);
    };

    socket.setTimeout(timeoutMs, () => finish(reject, new Error('clamd timed out')));
    socket.on('error', (err) => finish(reject, err));
    socket.on('data', (d) => chunks.push(d));
    socket.on('end', () => {
      const answer = Buffer.concat(chunks).toString('utf8').replace(/\0/g, '').trim();
      if (answer.endsWith('OK')) return finish(resolve, { clean: true });
      const found = /^stream: (.+) FOUND$/.exec(answer);
      if (found) return finish(resolve, { clean: false, signature: found[1] });
      return finish(reject, new Error(`clamd answered: ${answer || '(nothing)'}`));
    });

    socket.on('connect', () => {
      socket.write('zINSTREAM\0');
      for (let i = 0; i < buffer.length; i += CHUNK) {
        const part = buffer.subarray(i, i + CHUNK);
        const size = Buffer.alloc(4);
        size.writeUInt32BE(part.length);
        socket.write(size);
        socket.write(part);
      }
      socket.write(Buffer.alloc(4)); // end of stream
    });
  });
}
