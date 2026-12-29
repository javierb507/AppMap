const http = require('http');
const https = require('https');

// Nothing answered at that address, as opposed to answering with something odd
const UNREACHABLE_CODES = new Set([
  'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'EHOSTDOWN', 'ENETUNREACH', 'ETIMEDOUT', 'EADDRNOTAVAIL'
]);

/** IPv6 addresses need brackets inside a URL. */
function urlHost(host) {
  return host.includes(':') ? `[${host}]` : host;
}

/**
 * Checks whether a user-added service answers. Any HTTP reply counts as up.
 */
function probeUrl(target, timeoutMs = 1500) {
  const startTime = Date.now();
  return new Promise((resolve) => {
    const done = (result) => {
      clearTimeout(timer);
      resolve({ isHttp: false, isOnline: false, status: null, latencyMs: Date.now() - startTime, ...result });
      req.destroy();
    };
    const url = new URL(target);
    const client = url.protocol === 'https:' ? https : http;
    // Only reachability matters here, so self-signed dev certificates are fine
    const req = client.get(url, { rejectUnauthorized: false }, (res) => {
      res.resume();
      done({ isHttp: true, isOnline: true, status: res.statusCode, statusText: res.statusMessage, headers: { contentType: res.headers['content-type'] } });
    });
    const timer = setTimeout(() => done({ statusText: 'No response' }), timeoutMs);
    req.on('error', (err) => {
      if (UNREACHABLE_CODES.has(err.code)) done({ statusText: 'Not running' });
      else done({ isOnline: true, isRawTcp: true, statusText: 'TCP Service (Non-HTTP)' });
    });
  });
}

const MAX_BODY_BYTES = 64 * 1024;

// What a TLS server does with a plain HTTP request; databases react the same way
const NOT_PLAIN_HTTP_CODES = new Set(['ECONNRESET', 'EPROTO']);

/** nginx, Go and others answer plain HTTP on a TLS port with a 400 that says so. */
function asksForHttps({ status, body }) {
  return status === 400 && /https/i.test(body || '');
}

/**
 * Probes an HTTP or HTTPS port that the OS reports as listening
 * @param {number} port
 * @param {string} host default '127.0.0.1'
 * @param {number} timeoutMs default 1500
 */
async function probePort(port, host = '127.0.0.1', timeoutMs = 1500) {
  const plain = await requestRoot('http', port, host, timeoutMs);
  if (NOT_PLAIN_HTTP_CODES.has(plain.errorCode) || asksForHttps(plain)) {
    const secure = await requestRoot('https', port, host, timeoutMs);
    if (secure.isHttp) return withoutBody(secure);
  }
  return withoutBody(plain);
}

function withoutBody({ body, ...result }) {
  return result;
}

function requestRoot(protocol, port, host, timeoutMs) {
  const startTime = Date.now();

  return new Promise((resolve) => {
    let response = null;
    let latencyMs = 0;
    let body = '';
    let bytesRead = 0;
    let isDone = false;

    // Always drops the connection: a page that streams would otherwise stay open forever
    const finish = (result) => {
      if (isDone) return;
      isDone = true;
      clearTimeout(timer);
      resolve({ protocol, ...result });
      req.destroy();
    };

    const finishWithResponse = () => finish({
      ...analyzeResponse({
        statusCode: response.statusCode,
        statusMessage: response.statusMessage,
        headers: response.headers,
        body,
        protocol,
        port,
        host,
        latencyMs
      }),
      body
    });

    // The port accepted the connection, so the app is up even without an HTTP answer
    const finishWithoutHttp = (details) => finish({
      isHttp: false,
      isOnline: true,
      status: null,
      latencyMs: Date.now() - startTime,
      title: null,
      description: null,
      favicon: null,
      framework: null,
      headers: {},
      ...details
    });

    const timer = setTimeout(() => {
      if (response) finishWithResponse();
      else finishWithoutHttp({ statusText: 'Slow to respond' });
    }, timeoutMs);

    const req = (protocol === 'https' ? https : http).get({
      hostname: host,
      port,
      path: '/',
      agent: false,
      rejectUnauthorized: false, // self-signed certificates are normal in development
      headers: {
        'User-Agent': 'AppMap-DevScanner/1.0 (Macintosh; Localhost Scanner)',
        'Accept': 'text/html,application/xhtml+xml,application/json,*/*'
      }
    }, (res) => {
      response = res;
      latencyMs = Date.now() - startTime;
      res.on('data', (chunk) => {
        bytesRead += chunk.length;
        body += chunk.toString('utf8');
        if (bytesRead >= MAX_BODY_BYTES) finishWithResponse();
      });
      res.on('end', finishWithResponse);
      res.on('error', finishWithResponse);
    });

    req.on('error', (err) => {
      if (response) return finishWithResponse();
      // Analyze whether it might be a raw TCP server (Postgres, Redis, SSH, etc.)
      const isRawTcp = ['HPE_INVALID_CONSTANT', 'ECONNRESET', 'EPROTO'].includes(err.code);
      finishWithoutHttp({
        isRawTcp,
        errorCode: err.code,
        statusText: isRawTcp ? 'TCP Service (Non-HTTP)' : err.message,
        framework: detectRawFramework(port, err)
      });
    });
  });
}

/**
 * Analyzes the HTTP response body and headers
 */
function analyzeResponse({ statusCode, statusMessage, headers, body, protocol, port, host, latencyMs }) {
  // Extract Title
  let title = null;
  const titleMatch = body.match(/<title[^>]*>([^<]+)<\/title>/i);
  if (titleMatch && titleMatch[1]) {
    title = titleMatch[1].trim();
  }

  // Extract Meta Description
  let description = null;
  const descMatch = body.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)["']/i) ||
                    body.match(/<meta[^>]*content=["']([^"']+)["'][^>]*name=["']description["']/i);
  if (descMatch && descMatch[1]) {
    description = descMatch[1].trim();
  }

  // Extract Favicon
  const favicon = extractFavicon(body, `${protocol}://${urlHost(host)}:${port}`);

  // Detect Framework
  const framework = detectFramework({ headers, body, port });

  // If title is missing, try OpenGraph title or JSON API keys
  if (!title) {
    const ogTitle = body.match(/<meta[^>]*property=["']og:title["'][^>]*content=["']([^"']+)["']/i);
    if (ogTitle && ogTitle[1]) {
      title = ogTitle[1].trim();
    }
  }

  // If still no title and body is JSON (e.g., API root or Ollama)
  if (!title && headers['content-type'] && headers['content-type'].includes('application/json')) {
    try {
      const parsedJson = JSON.parse(body);
      if (parsedJson.name) title = parsedJson.name;
      else if (parsedJson.title) title = parsedJson.title;
      else if (parsedJson.message) title = parsedJson.message;
      else if (parsedJson.version) title = `API v${parsedJson.version}`;
      else title = 'JSON API Endpoint';
    } catch (_) {}
  }

  // Ollama specific detection: returns "Ollama is running"
  if (body.includes('Ollama is running') || port === 11434) {
    title = title || 'Ollama AI Runner';
  }

  return {
    isHttp: true,
    isOnline: true,
    status: statusCode,
    statusText: statusMessage,
    latencyMs,
    title,
    description,
    favicon,
    framework,
    server: headers['server'] || headers['x-powered-by'] || null,
    headers: {
      server: headers['server'],
      poweredBy: headers['x-powered-by'],
      contentType: headers['content-type']
    }
  };
}

// Things only the framework itself puts in a page. Its name alone proves nothing:
// "reactions" is not React and a blog may mention Django.
const PAGE_MARKERS = [
  ['Vite', /\/@vite\/client|vite\.svg|vite_plugin/i],
  ['Next.js', /__next_data__|\/_next\/static|self\.__next_f/i],
  ['React', /data-reactroot|\/@react-refresh|\breact(?:-dom)?(?:[@/][\w./-]*)?(?:\.(?:production|development))?(?:\.min)?\.js\b/i],
  ['Svelte', /data-sveltekit|__sveltekit|__svelte__|class=["'][^"']*\bsvelte-[a-z0-9]{5,}/i],
  ['Astro', /<astro-island|data-astro-/i],
  ['Vue', /data-v-app|\bdata-v-[0-9a-f]{8}\b|\bvue(?:@[\w./-]*|[\w./-]*\.global(?:\.prod)?|\.min)?\.js\b/i],
  ['Angular', /ng-version=|<app-root\b/i],
  ['FastAPI', /<title>[^<]*swagger ui<\/title>[\s\S]*openapi\.json|<title>fastapi/i],
  ['Streamlit', /<title>streamlit<\/title>|st-emotion-cache/i],
  ['Jupyter', /jupyter-config-data|data-jupyter-|<title>[^<]*jupyter|notebook_app/i],
  ['Gradio', /<gradio-app|gradio_config/i],
  ['Laravel', /<title>laravel<\/title>/i],
  ['Django', /csrfmiddlewaretoken|<title>[^<]*django/i]
];

/**
 * Detect framework from HTTP response hints
 */
/**
 * Robust Favicon extractor supporting order-independent attributes,
 * apple-touch-icon, SVGs, PNGs, and Data URIs.
 */
function extractFavicon(body, origin) {
  if (!body) return `${origin}/favicon.ico`;

  try {
    const linkRegex = /<link\b([^>]+)>/gi;
    let match;
    let candidateHref = null;

    while ((match = linkRegex.exec(body)) !== null) {
      const attrs = match[1];
      const isIconRel = /rel=["']?[^"'>]*(?:icon|apple-touch-icon)[^"'>]*["']?/i.test(attrs);
      if (isIconRel) {
        const hrefMatch = attrs.match(/href=["']?([^"'\s>]+)["']?/i);
        if (hrefMatch && hrefMatch[1]) {
          candidateHref = hrefMatch[1].trim();
          // If it's an explicit SVG or PNG, take it immediately
          if (candidateHref.endsWith('.svg') || candidateHref.endsWith('.png')) {
            break;
          }
        }
      }
    }

    if (candidateHref) {
      // 1. Data URI (e.g. data:image/svg+xml,... or data:image/png;base64,...)
      if (candidateHref.startsWith('data:')) {
        return candidateHref;
      }
      // 2. Protocol relative
      if (candidateHref.startsWith('//')) {
        return `${origin.split('//')[0]}${candidateHref}`;
      }
      // 3. Full HTTP/HTTPS URL
      if (candidateHref.startsWith('http://') || candidateHref.startsWith('https://')) {
        return candidateHref;
      }
      // 4. Absolute path
      if (candidateHref.startsWith('/')) {
        return `${origin}${candidateHref}`;
      }
      // 5. Relative path
      return `${origin}/${candidateHref}`;
    }
  } catch (_) {}

  return `${origin}/favicon.ico`;
}

function detectFramework({ headers, body, port }) {
  const html = body || '';
  const server = ((headers && headers['server']) || '').toLowerCase();
  const poweredBy = ((headers && headers['x-powered-by']) || '').toLowerCase();

  if (port === 11434 || /ollama is running/i.test(html)) return 'Ollama';
  if (poweredBy.includes('next.js')) return 'Next.js';
  const marker = PAGE_MARKERS.find(([, pattern]) => pattern.test(html));
  if (marker) return marker[0];

  if (poweredBy.includes('express')) return 'Express';
  if (server.includes('uvicorn')) return 'FastAPI / Uvicorn';
  if (server.includes('gunicorn')) return 'Python Gunicorn';
  if (server.includes('werkzeug')) return 'Flask';
  if (server.includes('caddy')) return 'Caddy';
  if (server.includes('nginx')) return 'Nginx';

  return null;
}

/**
 * Fallback for known raw TCP ports
 */
function detectRawFramework(port, err) {
  if (port === 5432) return 'PostgreSQL';
  if (port === 6379) return 'Redis';
  if (port === 27017) return 'MongoDB';
  if (port === 3306) return 'MySQL';
  if (port === 9200) return 'Elasticsearch';
  if (port === 5672) return 'RabbitMQ';
  if (port === 11434) return 'Ollama';
  return null;
}

module.exports = {
  probeUrl,
  probePort,
  detectFramework
};
