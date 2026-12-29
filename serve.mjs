import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const port = process.env.PORT || 8080;
createServer(async (req, res) => {
  const clean = req.url.split('?')[0];
  const path = clean === '/' ? '/index.html' : clean;
  try {
    const body = await readFile(join('public', path));
    res.writeHead(200, { 'content-type': types[extname(path)] || 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(404); res.end('not found'); }
}).listen(port, () => console.log(`Stellar Courier at http://localhost:${port}`));
