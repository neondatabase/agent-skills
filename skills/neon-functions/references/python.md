# Python Neon Functions

## Python functions

A Python function is an [ASGI](https://asgi.readthedocs.io/) app in a [uv](https://docs.astral.sh/uv/) project: a directory with a `pyproject.toml` and a `uv.lock`. It runs on CPython 3.14 on Linux arm64 (runtime `python314`), with the same 2048 MiB of memory, public URL, branch-scoped deploys, injected variables, and 15-minute limits as a Node function. Any ASGI 3 framework works: FastAPI, Starlette, Litestar, Quart, or Django through its `asgi.py`. A WSGI app needs a wrapper (see [WSGI apps](#wsgi-apps-flask)).

Python functions need a Neon CLI release with Python support. Install the latest with `npm install -g neon@latest`. Install uv too, for `uv add`, `uv lock`, and local runs. To package a function, the CLI downloads its own uv and Python 3.14 the first time, and `NEON_UV` points it at a uv you provide instead.

### Start a project

Scaffold a FastAPI function from the Function Registry:

```bash
neon functions new python --yes
```

It writes `functions/python/pyproject.toml` and `functions/python/main.py`, locks it with `uv lock` (asked in a terminal; `--yes` or `--install` without one), and declares the function in `neon.ts` (creating it when missing):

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

The CLI reads the project without running it: it finds the ASGI app (`[tool.fastapi] entrypoint`, a Django project's `asgi.py`, or FastAPI's `main.py`/`app.py`/`api.py` convention) and its framework, asks you to confirm the framework (which picks the proposed `build`), the `entrypoint`, and a `build` command, and writes the `entrypoint` and `build` to `neon.ts`. Deploys use exactly what `neon.ts` says and never search the project again. Pass `--entrypoint`, `--framework`, and `--build` (or `--no-build`) to answer the questions, or `-y` to take what was found. For Django it proposes `python manage.py collectstatic --noinput`, which needs `STATIC_ROOT` in the settings (for example `STATIC_ROOT = BASE_DIR / "staticfiles"`).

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

To deploy one function without `neon.ts`, pass the runtime: `neon functions deploy api --runtime python314 --src ./api --entrypoint main:app` (`--src` defaults to the current directory, `--entrypoint` to `main:app`; `--build` and `--env KEY=VALUE` are optional). Without `--runtime python314` the command treats the directory as a Node function. Pass `--runtime`, `--src`, and `--entrypoint`, and `--build` if the function has one, every time you use it, an env update included, or a Django function can lose its entrypoint and its `collectstatic` build, and a run from another directory packages the wrong one. With a `neon.ts`, change env with `neon deploy --env <file>` instead.

A deploy copies the function's directory (files git ignores stay out, and so do `.env` files, even tracked ones, since the function's environment comes from `neon.ts`), runs `build` in the copy, installs the `uv.lock` dependencies, checks that the entrypoint's module is in the bundle, compiles bytecode, and uploads a ZIP. Your directory is never written to.

### Run locally

`neon dev` doesn't run Python functions yet: it skips them with a warning and serves the Node ones. Run the app with uvicorn from its directory, with the branch's variables from the file `neon env pull` wrote next to `neon.ts`. That's an existing `.env`, else `.env.local`, so pass `../../.env` instead when that's the one. `env pull` writes only Neon's variables, so also keep every key the function declares under `env` in `neon.ts` in that file, as for Node functions:

```bash
cd functions/python
uv run --env-file ../../.env.local --with 'uvicorn[standard]' uvicorn main:app --reload
```

`uvicorn[standard]` brings the WebSocket support uvicorn needs locally. The Neon runtime doesn't need it.

## Dependencies

Dependencies come from `uv.lock`, installed for Linux arm64 and Python 3.14. Add them with `uv add <package>` in the function's directory, which keeps `uv.lock` current. A deploy fails when `uv.lock` doesn't match `pyproject.toml`, so run `uv lock` after editing `pyproject.toml` by hand. Dev dependencies aren't installed.

- **Every dependency must be pure Python or ship a manylinux `aarch64` wheel (glibc 2.40 or older) for CPython 3.14.** A source distribution is built on your machine and kept only when the result is pure Python, since compiled code built there links against your machine's libraries. The deploy names each package that fails. Common swaps: `psycopg2` → `psycopg` (uses the runtime's libpq) or `psycopg2-binary`, `mysqlclient` → `pymysql`, `cx-oracle` → `oracledb`, `opencv-python` → `opencv-python-headless`.
- **Native libraries must come from the wheel or the runtime image.** The image is a minimal Ubuntu with glibc, libstdc++, OpenSSL, libpq, SQLite, zlib, zstd, lz4, libffi, glib, and Kerberos/LDAP, and no display or imaging libraries. The CLI checks every compiled file against the image's list before uploading. Packages that open system libraries while they run, such as `python-magic`, `weasyprint`, `cairocffi`, `cairosvg`, `pyvips`, `wand`, and `pyzbar`, can't find them.
- **Bundle limits:** 256 MiB compressed, 1 GiB uncompressed, and 65,534 files. A bundle over a limit is refused before upload, naming its largest packages.
- **Not supported yet:** a project whose version comes from VCS (`setuptools-scm`, `hatch-vcs`), because the packaged copy has no `.git`.

## The app at runtime

- **Lifespan runs** when the framework supports it (Django's ASGI handler serves HTTP only: no lifespan, and no WebSockets without Channels). Startup runs when the function loads, before its first request, and shutdown runs when the function is evicted, followed by `atexit` handlers. Open pools and clients in lifespan startup and close them in shutdown. Don't rely on signal handlers.
- **Requests run concurrently in one process,** each in its own asyncio task, and the process is reused across requests. Module and lifespan state is per-instance and lost on eviction, as in Node: persist what matters in Postgres. Prefer `async def` endpoints. A blocking call in an `async def` endpoint stalls every request on the instance. Django is the exception: its ORM is sync, so write sync views, which Django runs in a thread.
- **Logs.** `print()` and `logging` output become the function's log records, with `logging` levels, a traceback as one record. Read them with `neon logs query --source function`.
- **Work after the response.** The VM can be reclaimed once the response is sent, unless the app's ASGI call is still running: work the framework runs inside the call after sending the response keeps the VM alive until it finishes, up to 15 minutes. That covers FastAPI and Starlette `BackgroundTasks` and Litestar's `background` tasks. A detached task, such as one you start with `asyncio.create_task` and don't await, or Quart's `add_background_task`, isn't tracked and can be cut short. Pass the task (or the coroutine, instead of starting a task) to `wait_until` from Neon's [`neon-functions`](https://pypi.org/project/neon-functions/) package (`uv add neon-functions`), called from an `async def` endpoint while it handles the request, or await it before responding. Commit required writes before responding.
- **WebSockets** work through the framework's ASGI WebSocket support, with the same limits and rules as Node: heartbeat, [fan-out across isolates](websockets.md#fan-out-across-isolates-do-not-skip-this), and client reconnect. SSE is a streaming response (`StreamingResponse` with `text/event-stream`). Read [websockets.md](websockets.md) and [sse.md](sse.md) for the patterns. Their code is TypeScript, but the rules are the same.
- **Errors.** An unhandled exception before the response starts returns 502, with the traceback in the logs. Frameworks that catch exceptions and answer first return their own status instead: FastAPI and Starlette send 500. After the response starts, the connection is cut.
- **Environment variables** are in `os.environ`: `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, the other injected variables, and the `env` you declare in `neon.ts` (see [environment-variables.md](environment-variables.md)). `@neon/env` is a Node package, so read the variables directly. The Python counterpart of `@neon/functions` is the `neon-functions` package, with `wait_until` and `parse_trigger_delivery`.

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

from fastapi import FastAPI, Request
from psycopg_pool import AsyncConnectionPool


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.pool = AsyncConnectionPool(
        os.environ["DATABASE_URL"],
        min_size=1,
        max_size=5,
        open=False,
        # The pooled URL runs in transaction mode, where server-side prepared
        # statements don't carry over from one transaction to the next.
        kwargs={"prepare_threshold": None},
        # Replace a connection that dropped while idle before handing it out.
        check=AsyncConnectionPool.check_connection,
    )
    await app.state.pool.open()
    yield
    await app.state.pool.close()


app = FastAPI(lifespan=lifespan)


@app.get("/todos")
async def list_todos(request: Request):
    async with request.app.state.pool.connection() as conn:
        cur = await conn.execute("SELECT id, text FROM todos ORDER BY id")
        return [{"id": id, "text": text} for id, text in await cur.fetchall()]
```

Keep `max_size` small: each instance keeps its own pool, so connections scale with the number of live instances.

With SQLAlchemy, use the `psycopg` dialect (`uv add "sqlalchemy[asyncio]" psycopg`; the `asyncio` extra installs the `greenlet` the async engine needs). A plain `postgresql://` URL selects `psycopg2`, and SQLAlchemy's `asyncpg` dialect rejects the URL's `sslmode` and `channel_binding` parameters, so rewrite the scheme:

```python
import os

from sqlalchemy.ext.asyncio import create_async_engine

engine = create_async_engine(
    os.environ["DATABASE_URL"].replace("postgresql://", "postgresql+psycopg://", 1),
    pool_size=5,
    max_overflow=0,  # without it, SQLAlchemy opens up to 10 more
    pool_pre_ping=True,
    connect_args={"prepare_threshold": None},
)
```

Django doesn't read `DATABASE_URL`. Set `DATABASES` from it in the settings, for example with `dj-database-url` (`uv add dj-database-url psycopg`), and turn off server-side cursors, which the pooled URL's transaction mode breaks. Django's ASGI handler has no lifespan, so it opens its own connections rather than a pool you open at startup. `dj_database_url.config()` returns no database when `DATABASE_URL` isn't set, so a `build` such as `collectstatic` still runs without it:

```python
import os

import dj_database_url

DATABASES = {
    "default": {
        **dj_database_url.config(),
        "DISABLE_SERVER_SIDE_CURSORS": True,
    }
}
# The function's host suffix (Neon injects it; neon env pull writes it locally)
# and local runs. Add your custom domains.
ALLOWED_HOSTS = [os.environ.get("NEON_FUNCTION_HOST_SUFFIX", ""), "localhost", "127.0.0.1"]
DEBUG = False
SECRET_KEY = os.environ["DJANGO_SECRET_KEY"]
```

A `django-admin startproject` project starts with `DEBUG = True` and a hard-coded `SECRET_KEY`, which would serve debug pages on the function's public URL. Turn `DEBUG` off, and declare the key as a secret in the function's `env` in `neon.ts` (see [environment-variables.md](environment-variables.md)), which a `build` sees too.

Django doesn't serve the collected static files itself when `DEBUG` is off. Serve them from the function with [WhiteNoise](https://whitenoise.readthedocs.io/) (`uv add whitenoise`, then `"whitenoise.middleware.WhiteNoiseMiddleware"` right after `SecurityMiddleware` in `MIDDLEWARE`).

Authenticate callers and authorize access to rows before querying, as for any Function ([Production hardening](production-hardening.md)).

## Function Triggers

A [Function Trigger](function-triggers.md) POSTs JSON to a Python function the same way. Check each delivery with `parse_trigger_delivery` from the `neon-functions` package (`uv add neon-functions`), the Python counterpart of `parseTriggerDelivery`. It checks that the `x-neon-trigger-invocation-id` header matches the body's `invocation_id` and that the body is a delivery, and otherwise raises `TriggerDeliveryError`, whose `status_code` is 401 or 400:

```python
from fastapi import FastAPI, HTTPException, Request
from neon_functions import ScheduleTriggerInvocation, TriggerDeliveryError, parse_trigger_delivery

app = FastAPI()


@app.post("/on-trigger")
async def on_trigger(request: Request):
    try:
        delivery = parse_trigger_delivery(request.headers, await request.body())
    except TriggerDeliveryError as error:
        raise HTTPException(error.status_code, str(error)) from None
    if isinstance(delivery, ScheduleTriggerInvocation):
        return {"scheduled_at": delivery.data.scheduled_at}
    return {"bucket": delivery.data.bucket_name, "key": delivery.data.object_key}
```

Pass `request.headers` from FastAPI or Starlette. From Django, pass `request.scope["headers"]`, since older Django releases merge `_` and `-` in `request.headers`. A trigger posts to the function's `/` unless it sets `functionPath`, so declare this one with `functionPath: "/on-trigger"` ([function-triggers.md](function-triggers.md)). In Django, give `functionPath` the route's exact path, trailing slash included, and mark the view `@csrf_exempt`: Django's CSRF check would refuse every delivery, and the delivery check replaces it. Neon removes `x-neon-*` headers that clients send, also when they spell `-` as `_`, so on Neon a valid delivery came from a trigger. Off Neon anyone can send the header, so there the check proves nothing. The same delivery can arrive more than once with the same `invocation_id`, so use it to drop duplicates.
