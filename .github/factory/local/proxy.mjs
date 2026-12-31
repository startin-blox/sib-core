// The only way out of the agent's network: HTTPS and HTTP to the hosts in allowed-hosts.json, nothing else.
// The specs load files from these CDNs. Refused hosts are logged, to see what a new spec would need.
import { readFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { connect } from 'node:net';

const allowed = new Set(
  JSON.parse(
    readFileSync(
      process.env.ALLOWED_HOSTS ||
        new URL('./allowed-hosts.json', import.meta.url),
      'utf8',
    ),
  ),
);
const refused = new Set();
function accepts(host, port, wanted) {
  if (allowed.has(host) && Number(port) === wanted) return true;
  const target = `${host}:${port}`;
  if (!refused.has(target) && refused.size < 500) {
    refused.add(target);
    console.log(`refused ${target}`);
  }
  return false;
}

const server = createServer((req, res) => {
  let url;
  try {
    url = new URL(req.url);
  } catch {
    return res.writeHead(400).end();
  }
  const readOnly = req.method === 'GET' || req.method === 'HEAD';
  if (
    url.protocol !== 'http:' ||
    !readOnly ||
    !accepts(url.hostname, url.port || 80, 80)
  )
    return res.writeHead(403).end();
  const headers = { ...req.headers, host: url.host };
  const upstream = request(url, { method: req.method, headers }, answer => {
    res.writeHead(answer.statusCode, answer.headers);
    answer.pipe(res);
  });
  upstream.on('error', () =>
    res.headersSent ? res.destroy() : res.writeHead(502).end(),
  );
  upstream.end();
});
server.on('connect', (req, client, head) => {
  client.on('error', () => client.destroy());
  const [, host, port] = req.url.match(/^([a-z0-9.-]+):(\d+)$/i) ?? [];
  if (!host || !accepts(host.toLowerCase(), port, 443))
    return client.end('HTTP/1.1 403 Forbidden\r\n\r\n');
  const upstream = connect(443, host, () => {
    client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    upstream.write(head);
    upstream.pipe(client).pipe(upstream);
  });
  upstream.on('error', () => client.destroy());
  client.on('close', () => upstream.destroy());
});
server.listen(Number(process.env.PORT ?? 3128), () =>
  console.log(`listening on ${server.address().port}`),
);
