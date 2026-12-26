import 'dotenv/config';
import { createApp } from './app.js';
import { pool, initDb, closeDb } from './db.js';

const PORT = Number(process.env.PORT ?? 3000);
const DB_CONNECT_ATTEMPTS = 10;
const DB_CONNECT_DELAY_MS = 1500;

async function connectWithRetry() {
  for (let attempt = 1; ; attempt++) {
    try {
      await initDb();
      return;
    } catch (err) {
      if (attempt >= DB_CONNECT_ATTEMPTS) throw err;
      console.warn(`PostgreSQL no disponible (intento ${attempt}/${DB_CONNECT_ATTEMPTS}): ${err.message}. Reintentando...`);
      await new Promise((resolve) => setTimeout(resolve, DB_CONNECT_DELAY_MS));
    }
  }
}

async function start() {
  await connectWithRetry();

  const app = createApp(pool);
  const server = app.listen(PORT, () => {
    console.log(`shorty-api escuchando en http://localhost:${PORT}`);
  });

  let shuttingDown = false;
  function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`${signal} recibido, cerrando servidor...`);
    server.close(async () => {
      await closeDb();
      process.exit(0);
    });
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

start().catch((err) => {
  console.error('No se pudo iniciar shorty-api:', err.message);
  process.exit(1);
});
