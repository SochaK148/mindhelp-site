'use strict';
// MindHelp.chat — serwer plików statycznych z katalogu public/ dla Heroku.
// Bez zależności npm. Nie zapisuje własnych logów żądań (adresów IP itp.).
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT) || 8080;
const CANONICAL_HOST = 'www.mindhelp.chat';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

const NOT_FOUND_PAGE = `<!doctype html>
<html lang="pl"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Nie znaleziono strony — MindHelp.chat</title>
<link rel="icon" href="/assets/favicon.png" type="image/png"><link rel="stylesheet" href="/style.css"></head>
<body><main class="mh-article"><div class="mh-wrap mh-article-inner">
<p class="mh-eyebrow">MINDHELP.CHAT</p><h1>Nie znaleziono strony</h1>
<p>Ta strona nie istnieje lub zmieniła adres.</p>
<a class="mh-button" href="/">Przejdź do sklepu</a>
</div></main></body></html>
`;

// Host z nagłówka służy tylko do porównań; przekierowania prowadzą wyłącznie na znane adresy.
function knownHttpsOrigin(host) {
  if (host === CANONICAL_HOST || host.endsWith('.herokuapp.com')) return `https://${host}`;
  return `https://${CANONICAL_HOST}`;
}

function baseHeaders(host) {
  const h = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Frame-Options': 'SAMEORIGIN',
  };
  if (host === CANONICAL_HOST) h['Strict-Transport-Security'] = 'max-age=31536000';
  // Adres techniczny *.herokuapp.com nie powinien trafić do wyszukiwarek.
  if (host.endsWith('.herokuapp.com')) h['X-Robots-Tag'] = 'noindex, nofollow';
  return h;
}

function sendText(res, status, headers, body, isHead) {
  const buf = Buffer.from(body, 'utf8');
  res.writeHead(status, { ...headers, 'Content-Length': buf.length });
  res.end(isHead ? undefined : buf);
}

function notFound(res, headers, isHead) {
  sendText(res, 404, { ...headers, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }, NOT_FOUND_PAGE, isHead);
}

const server = http.createServer((req, res) => {
  const host = String(req.headers.host || '').toLowerCase().split(':')[0];
  const headers = baseHeaders(host);
  const isHead = req.method === 'HEAD';

  if (req.method !== 'GET' && !isHead) {
    sendText(res, 405, { ...headers, Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' }, 'Method Not Allowed\n', isHead);
    return;
  }

  // Heroku kończy TLS na routerze i podaje oryginalny protokół w X-Forwarded-Proto.
  const proto = req.headers['x-forwarded-proto'];
  const wrongHost = host === 'mindhelp.chat';
  if (proto === 'http' || wrongHost) {
    const origin = wrongHost ? `https://${CANONICAL_HOST}` : knownHttpsOrigin(host);
    res.writeHead(301, { ...headers, Location: origin + req.url, 'Content-Length': 0 });
    res.end();
    return;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    sendText(res, 400, { ...headers, 'Content-Type': 'text/plain; charset=utf-8' }, 'Bad Request\n', isHead);
    return;
  }
  if (pathname.includes('\0')) return notFound(res, headers, isHead);
  if (pathname.endsWith('/')) pathname += 'index.html';

  const file = path.join(ROOT, path.normalize(pathname));
  const type = TYPES[path.extname(file).toLowerCase()];
  const hidden = path.relative(ROOT, file).split(path.sep).some((part) => part.startsWith('.'));
  if (!file.startsWith(ROOT + path.sep) || hidden || !type) return notFound(res, headers, isHead);

  fs.stat(file, (err, stat) => {
    if (err || !stat.isFile()) return notFound(res, headers, isHead);

    const lastModified = new Date(Math.floor(stat.mtimeMs / 1000) * 1000);
    const fileHeaders = {
      ...headers,
      'Content-Type': type,
      'Last-Modified': lastModified.toUTCString(),
      // HTML zawsze świeży (zmiany treści/prawne widać od razu), reszta na 1 dzień.
      'Cache-Control': type.startsWith('text/html') ? 'no-cache' : 'public, max-age=86400',
    };

    const since = Date.parse(req.headers['if-modified-since'] || '');
    if (!Number.isNaN(since) && lastModified.getTime() <= since) {
      res.writeHead(304, fileHeaders);
      res.end();
      return;
    }

    res.writeHead(200, { ...fileHeaders, 'Content-Length': stat.size });
    if (isHead) { res.end(); return; }
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  });
});

server.listen(PORT, () => {
  console.log(`MindHelp.chat: serwer statyczny nasłuchuje na porcie ${PORT}`);
});
