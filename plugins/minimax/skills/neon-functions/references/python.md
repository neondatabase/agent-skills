# Python Neon Functions

## Python functions

A Python function is an [ASGI](https://asgi.readthedocs.io/) app in a [uv](https://docs.astral.sh/uv/) project: a directory with a `pyproject.toml` and a `uv.lock`. It runs on CPython 3.14 on Linux arm64 (runtime `python314`), with the same 2048 MiB of memory, public URL, branch-scoped deploys, injected variables, and 15-minute limits as a Node function. Any ASGI 3 framework works: FastAPI, Starlette, Litestar, Quart, or Django through its `asgi.py`. A WSGI app needs a wrapper (see [WSGI apps](#wsgi-apps-flask)).

Python functions need a Neon CLI release with Python support. Install the latest with `npm install -g neon@latest`, and install uv. The CLI downloads its own uv and Python 3.14 the first time it packages a function, and `NEON_UV` points it at a uv you provide.

### Start a project

Scaffold a FastAPI function from the Function Registry:

```bash
neon functions new python
```

It writes `functions/python/pyproject.toml` and `functions/python/main.py`, runs `uv lock`, and declares the function in `neon.ts` (creating it when missing):

```python
# functions/python/main.py
from fastapi import FastAPI
from pydantic import BaseModel

app = FastAPI()


@app.get("/")
async def root():
    return {"message": "Hello from Neon Functions!"}


class Greeting(BaseModel):
    name: str


@app.post("/greetings")
async def create_greeting(greeting: Greeting):
    return {"message": f"Hello, {greeting.name}!"}
```

```toml
# functions/python/pyproject.toml
[project]
name = "python-function"
version = "0.1.0"
requires-python = ">=3.14"
dependencies = [
    "fastapi==0.165.0",
]
```

Declare each endpoint as its own route. FastAPI uses the first route that matches, so a catch-all such as `/{path:path}` hides every route declared after it.

For a project you already have, declare it with `neon functions add`:

```bash
neon functions add api --source ./api
```

The CLI reads the project without running it: it finds the ASGI app (`[tool.fastapi] entrypoint`, a Django project's `asgi.py`, or FastAPI's `main.py`/`app.py`/`api.py` convention) and its framework, asks you to confirm the framework, the `entrypoint`, and a `build` command, and writes them to `neon.ts`. Deploys use exactly what `neon.ts` says and never search the project again. Pass `--entrypoint`, `--framework`, and `--build` (or `--no-build`) to answer the questions, or `-y` to take what was found. For Django it proposes `python manage.py collectstatic --noinput`, which needs `STATIC_ROOT` in the settings (for example `STATIC_ROOT = BASE_DIR / "staticfiles"`).

### Declare it in `neon.ts`

```typescript
// neon.ts
import { defineConfig } from "@neon/config/v1";

export default defineConfig({
  functions: {
    api: {
      name: "Python API",
      source: "./api", // the directory holding pyproject.toml
      runtime: "python314",
      entrypoint: "main:app", // module:attr; main:app is the default
      // build: "python manage.py collectstatic --noinput",
    },
  },
});
```

| Field        | Meaning                                                                                                                                                                                                                                                                                                                                      |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `runtime`    | `"python314"`. Without it a function is Node (`"nodejs24"`). A function's runtime can't change after its first deploy: the CLI refuses a deploy with another runtime. Use a new slug instead.                                                                                                                                                |
| `source`     | The directory holding the project's `pyproject.toml`, relative to `neon.ts`.                                                                                                                                                                                                                                                                 |
| `entrypoint` | The ASGI app as `module:attr`, importable from `source`: `"main:app"` (the default, the `app` in `main.py`) or `"mysite.asgi:application"`.                                                                                                                                                                                                  |
| `build`      | Optional shell command run before each deploy, through `uv run` in a copy of the function's directory. What it writes there ships with the function. The copy has no `node_modules`, and a bundle can't hold the symlinks an install leaves, so a frontend build cleans up after itself: `"npm ci && npm run build && rm -rf node_modules"`. |

`env` and `customDomains` work as they do for Node functions. `bundler` and `externalPackages` are Node-only. A repository with only Python functions needs no `npm install`: the CLI loads `neon.ts` with its own `@neon/config`. A project that has an older `@neon/config` installed must upgrade it.

### Deploy

```bash
neon deploy --env <file>   # every function in neon.ts, Python ones included
neon functions get api     # invocation_url is the public URL
```

To deploy one function without `neon.ts`, pass the runtime: `neon functions deploy api --runtime python314 --src ./api --entrypoint main:app` (`--src` defaults to the current directory, `--entrypoint` to `main:app`; `--build` and `--env KEY=VALUE` are optional). Without `--runtime python314` the command treats the directory as a Node function.

A deploy copies the function's directory (files git ignores stay out), runs `build` in the copy, installs the `uv.lock` dependencies, checks that the entrypoint's module is in the bundle, compiles bytecode, and uploads a ZIP. Your directory is never written to.

### Run locally

`neon dev` doesn't run Python functions yet: it skips them with a warning and serves the Node ones. Run the app with uvicorn from its directory, with the branch's variables from the file `neon env pull` wrote next to `neon.ts` (`.env.local` or `.env`):

```bash
cd functions/python
uv run --env-file ../../.env.local --with uvicorn uvicorn main:app --reload
```

## Dependencies

Dependencies come from `uv.lock`, installed for Linux arm64 and Python 3.14. Add them with `uv add <package>` in the function's directory, which keeps `uv.lock` current. A deploy fails when `uv.lock` doesn't match `pyproject.toml`, so run `uv lock` after editing `pyproject.toml` by hand. Dev dependencies aren't installed.

- **Every dependency must be pure Python or ship a manylinux `aarch64` wheel (glibc 2.40 or older) for CPython 3.14.** A source distribution is built on your machine and kept only when the result is pure Python, since compiled code built there links against your machine's libraries. The deploy names each package that fails. Common swaps: `psycopg2` → `psycopg` (uses the runtime's libpq) or `psycopg2-binary`, `mysqlclient` → `pymysql`, `cx-oracle` → `oracledb`, `opencv-python` → `opencv-python-headless`.
- **Native libraries must come from the wheel or the runtime image.** The image is a minimal Ubuntu with glibc, libstdc++, OpenSSL, libpq, SQLite, zlib, zstd, lz4, libffi, glib, and Kerberos/LDAP, and no display or imaging libraries. The CLI checks every compiled file against the image's list before uploading. Packages that open system libraries while they run, such as `python-magic`, `weasyprint`, `cairocffi`, `cairosvg`, `pyvips`, `wand`, and `pyzbar`, can't find them.
- **Bundle limits:** 256 MiB compressed, 1 GiB uncompressed, and 65,534 files. A bundle over a limit is refused before upload, naming its largest packages.
- **Not supported yet:** a project whose version comes from VCS (`setuptools-scm`, `hatch-vcs`), because the packaged copy has no `.git`.

## The app at runtime

- **Lifespan runs.** Startup runs when the function loads, before its first request, and shutdown runs when the function is evicted, followed by `atexit` handlers. Open pools and clients in lifespan startup and close them in shutdown. Don't rely on signal handlers.
- **Requests run concurrently in one process,** each in its own asyncio task, and the process is reused across requests. Module and lifespan state is per-instance and lost on eviction, as in Node: persist what matters in Postgres. Prefer `async def` endpoints. A blocking call in an `async def` endpoint stalls every request on the instance.
- **Logs.** `print()` and `logging` output become the function's log records, with `logging` levels, a traceback as one record. Read them with `neon logs query --source function`.
- **Work after the response.** The VM can be reclaimed once the response is sent. FastAPI and Starlette `BackgroundTasks` keep it alive until they finish, up to 15 minutes. A task you start with `asyncio.create_task` and don't await isn't tracked and can be cut short, so await it before responding or use `BackgroundTasks`. Commit required writes before responding.
- **WebSockets** work through the framework's ASGI WebSocket support, with the same limits and rules as Node: heartbeat, [fan-out across isolates](websockets.md#fan-out-across-isolates-do-not-skip-this), and client reconnect. SSE is a streaming response (`StreamingResponse` with `text/event-stream`). Read [websockets.md](websockets.md) and [sse.md](sse.md) for the patterns. Their code is TypeScript, but the rules are the same.
- **Errors.** An exception before the response starts returns 502. After it starts, the connection is cut.
- **Environment variables** are in `os.environ`: `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, the other injected variables, and the `env` you declare in `neon.ts` (see [environment-variables.md](environment-variables.md)). `@neon/env` and `@neon/functions` are Node packages, so read the variables directly.

### WSGI apps (Flask)

Neon runs ASGI apps, so a Flask (WSGI) app fails to load. Wrap it with [a2wsgi](https://pypi.org/project/a2wsgi/) and point `entrypoint` at the wrapped app:

```bash
uv add a2wsgi
```

```python
from a2wsgi import WSGIMiddleware
from flask import Flask

flask_app = Flask(__name__)
app = WSGIMiddleware(flask_app)
```

For Django, use the project's `asgi.py` (`mysite.asgi:application`), not `wsgi.py`.

## Connecting to Postgres

Use the pooled `DATABASE_URL` for request traffic and `DATABASE_URL_UNPOOLED` for migrations, `LISTEN`/`NOTIFY`, and long transactions, as in [postgres.md](postgres.md). Create one small pool per instance in lifespan startup, and reuse it across requests. `psycopg` 3 with `psycopg-pool` uses the runtime's libpq (`uv add psycopg psycopg-pool`; add the `binary` extra, `psycopg[binary]`, if your machine has no libpq for local runs):

```python
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from psycopg_pool import AsyncConnectionPool

pool = AsyncConnectionPool(os.environ["DATABASE_URL"], min_size=1, max_size=5, open=False)


@asynccontextmanager
async def lifespan(app: FastAPI):
    await pool.open()
    yield
    await pool.close()


app = FastAPI(lifespan=lifespan)


@app.get("/todos")
async def list_todos():
    async with pool.connection() as conn:
        cur = await conn.execute("SELECT id, text FROM todos ORDER BY id")
        return [{"id": id, "text": text} for id, text in await cur.fetchall()]
```

Keep `max_size` small: each instance keeps its own pool, so connections scale with the number of live instances. SQLAlchemy (on `psycopg` or `asyncpg`) and Django's database layer work the same way, from `DATABASE_URL`. Authenticate callers and authorize access to rows before querying, as for any Function ([Production hardening](production-hardening.md)).

## Function Triggers

A [Function Trigger](function-triggers.md) POSTs JSON to a Python function the same way. The delivery carries an `x-neon-trigger-invocation-id` header equal to the body's `invocation_id`. Neon's router removes `x-neon-*` headers that clients send, so on Neon a request whose header matches its body's `invocation_id` came from a trigger. Answer 401 when the header is missing or doesn't match, and 400 when the body isn't a delivery. The same delivery can arrive more than once with the same `invocation_id`, so use it to drop duplicates. With Django, read the header from `request.scope["headers"]` rather than `request.headers`, which older releases build by merging `_` and `-` in header names.
