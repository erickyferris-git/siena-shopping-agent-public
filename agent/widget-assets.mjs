// Serves the chat widget (widget/siena-chat.js and .css) from the widget server, so the Shopify extension only ships a
// ~1 KB loader and stays under theme check's 10,000 byte cap on app block JavaScript. Widget changes deploy with
// `git push` (Render), not `shopify app deploy`.
//
// Files are read once at startup, gzipped, and given an ETag. Browsers cache for 60 seconds, then revalidate (a 304
// is cheap), so a deploy reaches shoppers within a minute.
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TYPES = { js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8' };
export const WIDGET_FILES = ['siena-chat.js', 'siena-chat.css', 'siena-demo.js']; // siena-demo.js: the demo panel, demo mode only

export function loadWidgetAssets(dir = fileURLToPath(new URL('../widget/', import.meta.url))) {
  const assets = new Map();
  for (const name of WIDGET_FILES) {
    const body = readFileSync(join(dir, name));
    assets.set(name, {
      body,
      gzip: gzipSync(body),
      etag: `"${createHash('sha256').update(body).digest('hex').slice(0, 16)}"`,
      type: TYPES[name.split('.').pop()],
    });
  }
  return assets;
}

// Returns true if it handled the request.
export function serveWidgetAsset(req, res, pathname, assets) {
  const m = req.method === 'GET' || req.method === 'HEAD' ? pathname.match(/^\/widget\/([a-z-]+\.(?:js|css))$/) : null;
  const a = m && assets?.get(m[1]);
  if (!a) return false;
  const headers = {
    'Content-Type': a.type,
    'Cache-Control': 'public, max-age=60, must-revalidate',
    ETag: a.etag,
    Vary: 'Accept-Encoding',
    'Access-Control-Allow-Origin': '*',
  };
  if (req.headers['if-none-match'] === a.etag) { res.writeHead(304, headers); res.end(); return true; }
  const gz = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  const body = gz ? a.gzip : a.body;
  res.writeHead(200, { ...headers, ...(gz ? { 'Content-Encoding': 'gzip' } : {}), 'Content-Length': body.length });
  res.end(req.method === 'HEAD' ? undefined : body);
  return true;
}
