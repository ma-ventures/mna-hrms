// Temporary capture server for the CP Plus device's push ("server") mode.
// Logs every request the device sends and acknowledges it. Never sends commands.
import net from 'node:net';
import fs from 'node:fs';

const PORT = Number(process.env.CAPTURE_PORT || 5006);
const LOG = 'C:\\attendance-sync\\logs\\push-capture.log';
const log = (s) => fs.appendFileSync(LOG, `[${new Date().toISOString()}] ${s}\n`);

const printable = (buf) =>
  buf.toString('latin1').replace(/[^\x20-\x7e\r\n]/g, '.');

net
  .createServer((sock) => {
    const from = `${sock.remoteAddress}:${sock.remotePort}`;
    let data = Buffer.alloc(0);
    let replied = false;
    log(`CONNECT ${from}`);
    sock.setTimeout(15000, () => sock.destroy());

    sock.on('data', (chunk) => {
      data = Buffer.concat([data, chunk]);
      const headEnd = data.indexOf('\r\n\r\n');
      if (headEnd < 0) return;
      const head = data.subarray(0, headEnd).toString('latin1');
      const len = Number((/content-length:\s*(\d+)/i.exec(head) || [])[1] || 0);
      if (data.length < headEnd + 4 + len) return; // wait for the full body
      if (replied) return;
      replied = true;

      const body = data.subarray(headEnd + 4, headEnd + 4 + len);
      const code = (/request_code:\s*(\S+)/i.exec(head) || [])[1] || '';
      log(`REQUEST from ${from}\n${head}\n--- body ${body.length} bytes (hex first 32: ${body.subarray(0, 32).toString('hex')})\n${printable(body.subarray(0, 4000))}\n---`);

      let reply;
      if (/\/hdata\.aspx/i.test(head.split('\r\n')[0])) {
        reply = 'HTTP/1.0 200 OK\r\nContent-Type: text/plain\r\nContent-Length: 2\r\nConnection: close\r\n\r\nOK';
      } else {
        // EBKN/FkWeb style: ack in a header, empty body. receive_cmd => no command queued.
        reply = 'HTTP/1.0 200 OK\r\nresponse_code: OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n';
      }
      log(`REPLY (${code || 'no request_code'}): ${reply.split('\r\n')[0]}`);
      sock.end(reply);
    });

    sock.on('close', () => {
      if (!replied && data.length) log(`RAW (non-HTTP or incomplete) from ${from}, ${data.length} bytes:\nhex: ${data.subarray(0, 64).toString('hex')}\n${printable(data.subarray(0, 2000))}`);
      log(`CLOSE ${from}`);
    });
    sock.on('error', (e) => log(`ERROR ${from}: ${e.message}`));
  })
  .listen(PORT, '0.0.0.0', () => log(`listening on ${PORT}`));
