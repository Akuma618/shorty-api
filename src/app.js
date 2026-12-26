import { randomBytes } from 'node:crypto';
import express from 'express';

const CODE_LENGTH = 7;
const MAX_CODE_ATTEMPTS = 5;
const ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const RESERVED_CODES = new Set(['health', 'metrics']);

function generateCode() {
  const bytes = randomBytes(CODE_LENGTH);
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) {
    code += ALPHABET[bytes[i] % ALPHABET.length];
  }
  if (RESERVED_CODES.has(code)) return generateCode();
  return code;
}

const DEFAULT_PAGE_LIMIT = 50;
const MAX_PAGE_LIMIT = 100;

function parseQueryInt(value, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function isValidHttpUrl(value) {
  if (typeof value !== 'string') return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function createApp(db) {
  const app = express();

  const startedAt = Date.now();
  const metrics = {
    requestsTotal: 0,
    urlsCreatedTotal: 0,
    redirectsTotal: 0,
    notFoundTotal: 0,
  };

  app.disable('x-powered-by');

  app.use((req, res, next) => {
    if (req.path !== '/metrics') metrics.requestsTotal++;
    next();
  });

  app.use(express.json());

  app.get('/health', async (_req, res) => {
    const uptimeSeconds = Math.floor((Date.now() - startedAt) / 1000);
    const timestamp = new Date().toISOString();

    try {
      await db.query('SELECT 1');
      return res.json({ status: 'ok', db: 'up', uptimeSeconds, timestamp });
    } catch {
      return res.status(503).json({ status: 'error', db: 'down', uptimeSeconds, timestamp });
    }
  });

  app.get('/metrics', async (_req, res) => {
    const uptimeSeconds = (Date.now() - startedAt) / 1000;

    let dbUp = 1;
    let urlsStored = 0;
    try {
      const { rows } = await db.query('SELECT COUNT(*)::int AS count FROM urls');
      urlsStored = rows[0].count;
    } catch {
      dbUp = 0;
    }

    const lines = [
      '# HELP shorty_http_requests_total Total de peticiones HTTP recibidas.',
      '# TYPE shorty_http_requests_total counter',
      `shorty_http_requests_total ${metrics.requestsTotal}`,
      '# HELP shorty_urls_created_total Total de URLs cortas creadas.',
      '# TYPE shorty_urls_created_total counter',
      `shorty_urls_created_total ${metrics.urlsCreatedTotal}`,
      '# HELP shorty_redirects_total Total de redirecciones realizadas.',
      '# TYPE shorty_redirects_total counter',
      `shorty_redirects_total ${metrics.redirectsTotal}`,
      '# HELP shorty_redirects_not_found_total Total de redirecciones a códigos inexistentes.',
      '# TYPE shorty_redirects_not_found_total counter',
      `shorty_redirects_not_found_total ${metrics.notFoundTotal}`,
      '# HELP shorty_urls_stored Número de URLs cortas almacenadas actualmente.',
      '# TYPE shorty_urls_stored gauge',
      `shorty_urls_stored ${urlsStored}`,
      '# HELP shorty_db_up Indica si la base de datos PostgreSQL responde (1 = sí, 0 = no).',
      '# TYPE shorty_db_up gauge',
      `shorty_db_up ${dbUp}`,
      '# HELP shorty_db_pool_connections Conexiones del pool de PostgreSQL por estado.',
      '# TYPE shorty_db_pool_connections gauge',
      `shorty_db_pool_connections{state="total"} ${db.totalCount ?? 0}`,
      `shorty_db_pool_connections{state="idle"} ${db.idleCount ?? 0}`,
      `shorty_db_pool_connections{state="waiting"} ${db.waitingCount ?? 0}`,
      '# HELP shorty_uptime_seconds Tiempo de actividad del proceso en segundos.',
      '# TYPE shorty_uptime_seconds gauge',
      `shorty_uptime_seconds ${uptimeSeconds}`,
      '',
    ];
    res.type('text/plain; version=0.0.4; charset=utf-8').send(lines.join('\n'));
  });

  app.get('/api/urls', async (req, res) => {
    const limit = parseQueryInt(req.query.limit, DEFAULT_PAGE_LIMIT);
    const offset = parseQueryInt(req.query.offset, 0);

    if (limit === null || limit < 1 || limit > MAX_PAGE_LIMIT || offset === null) {
      return res.status(400).json({
        error: 'InvalidQuery',
        message: `"limit" debe ser un entero entre 1 y ${MAX_PAGE_LIMIT} y "offset" un entero mayor o igual a 0.`,
      });
    }

    const [countResult, rowsResult] = await Promise.all([
      db.query('SELECT COUNT(*)::int AS total FROM urls'),
      db.query(
        `SELECT code, original_url, created_at, clicks
         FROM urls
         ORDER BY created_at DESC, code ASC
         LIMIT $1 OFFSET $2`,
        [limit, offset],
      ),
    ]);

    const baseUrl = `${req.protocol}://${req.get('host')}`;
    return res.json({
      total: countResult.rows[0].total,
      limit,
      offset,
      urls: rowsResult.rows.map((row) => ({
        shortUrl: `${baseUrl}/${row.code}`,
        code: row.code,
        url: row.original_url,
        createdAt: row.created_at,
        clicks: row.clicks,
      })),
    });
  });

  app.post('/api/urls', async (req, res) => {
    const { url } = req.body ?? {};
    if (!isValidHttpUrl(url)) {
      return res.status(400).json({
        error: 'InvalidUrl',
        message: 'El campo "url" debe ser una URL válida con protocolo http o https.',
      });
    }

    for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt++) {
      const code = generateCode();
      const { rows } = await db.query(
        `INSERT INTO urls (code, original_url)
         VALUES ($1, $2)
         ON CONFLICT (code) DO NOTHING
         RETURNING code, original_url, created_at, clicks`,
        [code, url],
      );

      // Si hubo colisión con un código existente, se intenta con otro.
      if (rows.length === 0) continue;

      const row = rows[0];
      metrics.urlsCreatedTotal++;
      const shortUrl = `${req.protocol}://${req.get('host')}/${row.code}`;
      return res.status(201).json({
        shortUrl,
        code: row.code,
        url: row.original_url,
        createdAt: row.created_at,
        clicks: row.clicks,
      });
    }

    return res.status(500).json({
      error: 'CodeGenerationFailed',
      message: 'No se pudo generar un código único, intenta de nuevo.',
    });
  });

  app.get('/:code', async (req, res) => {
    const { rows } = await db.query(
      `UPDATE urls
       SET clicks = clicks + 1
       WHERE code = $1
       RETURNING original_url`,
      [req.params.code],
    );

    if (rows.length === 0) {
      metrics.notFoundTotal++;
      return res.status(404).json({ error: 'NotFound', message: 'URL corta no encontrada.' });
    }

    metrics.redirectsTotal++;
    return res.redirect(302, rows[0].original_url);
  });

  app.use((req, res) => {
    res.status(404).json({ error: 'NotFound', message: `Ruta no encontrada: ${req.method} ${req.path}` });
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'InvalidJson', message: 'El cuerpo de la petición no es un JSON válido.' });
    }
    console.error(err);
    return res.status(500).json({ error: 'InternalServerError', message: 'Error interno del servidor.' });
  });

  return app;
}
