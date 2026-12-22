# Payments Sandbox API

A sandbox payments API for testing payment integrations. It runs on Node.js 20 and keeps everything in memory: there is no database and no authentication. Restarting the server clears all data.

## Requirements

- Node.js 20.19 or newer (CI runs on Node.js 20)
- npm

## Setup

```sh
git clone https://github.com/gotfridas-cloud/tst-factory.git
cd tst-factory
npm install
```

## Run

```sh
npm start
```

The server listens on port 3000. Set the `PORT` environment variable to use another port.

Check that it's running:

```sh
curl -i http://localhost:3000/health
```

```http
HTTP/1.1 200 OK
Content-Type: application/json; charset=utf-8

{"status":"ok"}
```

## Test and lint

```sh
npm test       # Jest + Supertest
npm run lint   # ESLint
```

GitHub Actions runs `npm run lint` and `npm test` on Node.js 20 for every pull request and every push to `main` (workflow: `.github/workflows/ci.yml`). The `lint-and-test` check must pass before a pull request can be merged.

## Endpoints

| Method | Path | Description |
|---|---|---|
| GET | `/health` | Returns `200` with `{"status":"ok"}` |

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for the branch, commit, and pull request rules and the Definition of Done. Changes are listed in [CHANGELOG.md](CHANGELOG.md).
