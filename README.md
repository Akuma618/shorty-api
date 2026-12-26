# shorty-api

Microservicio acortador de URLs con Node.js + Express y PostgreSQL.

## Requisitos

- Node.js 20+ (probado con Node 22)
- PostgreSQL 16 (incluido en `docker-compose.yml`)

## Configuración

Copia `.env.example` a `.env` y ajusta los valores. `DATABASE_URL` es obligatoria:

```bash
POSTGRES_USER=shorty
POSTGRES_PASSWORD=shorty_local_pass
POSTGRES_DB=shorty_db
POSTGRES_PORT=5432

DATABASE_URL="postgresql://shorty:shorty_local_pass@localhost:5432/shorty_db?schema=public"
```

## Ejecutar en local

```bash
docker compose up -d db   # levanta PostgreSQL
npm install
npm start                 # http://localhost:3000 (o PORT=xxxx npm start)
npm run dev               # recarga automática con node --watch
```

Al arrancar, el servicio crea la tabla `urls` si no existe (`CREATE TABLE IF NOT EXISTS`).

## Ejecutar con Docker

```bash
docker build -t shorty-api .
docker run --rm -p 3000:3000 --env-file .env shorty-api
```

Nota: dentro de un contenedor `localhost` apunta al propio contenedor, así que si la base de datos corre en otro contenedor usa el host `db` (o `host.docker.internal` si está en el host) en `DATABASE_URL`.

## Endpoints

| Método | Ruta | Descripción |
| --- | --- | --- |
| `GET` | `/health` | Estado del servicio y de la conexión a PostgreSQL (`200` si todo va bien, `503` si la DB no responde) |
| `GET` | `/metrics` | Métricas en formato Prometheus (peticiones, URLs creadas, redirecciones, 404, pool de PostgreSQL, uptime) |
| `GET` | `/api/urls` | Lista las URLs registradas, ordenadas de más reciente a más antigua. Query opcional: `limit` (1-100, por defecto 50) y `offset` (por defecto 0) |
| `POST` | `/api/urls` | Crea una URL corta. Body: `{ "url": "https://ejemplo.com" }` |
| `GET` | `/:code` | Redirige (302) a la URL original e incrementa el contador de clics |

### Ejemplos

```bash
curl -X POST http://localhost:3000/api/urls \
  -H 'Content-Type: application/json' \
  -d '{"url":"https://example.com"}'
# {"shortUrl":"http://localhost:3000/aB3dE7x","code":"aB3dE7x","url":"https://example.com",...}

curl "http://localhost:3000/api/urls?limit=10&offset=0"
curl -i http://localhost:3000/aB3dE7x
curl http://localhost:3000/health
curl http://localhost:3000/metrics
```

## Estructura

```
src/
├── app.js      # rutas, validación, métricas y manejo de errores
├── db.js       # pool de PostgreSQL y creación de la tabla urls
└── server.js   # arranque, reintentos de conexión y apagado limpio
```
