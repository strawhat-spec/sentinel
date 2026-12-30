# SENTINEL — Event review

**Local development version 0.3** · Muhammad Taimoor

Import authorized JSON events with unique IDs, actor aliases and Unix or timezone-aware timestamps. Review suspicious activity with evidence and decision history.

## Start locally

Use Python 3.12 with SQLite support. Run these commands in this repository.

    python -m venv .venv
    source .venv/bin/activate
    python -m pip install -r requirements.txt
    python server.py

On Windows PowerShell, replace the second command with **.\.venv\Scripts\Activate.ps1**.

Open [the local app](http://127.0.0.1:8102/). Set the PORT environment variable to change the port. Stop with Ctrl+C.

## Workspace pages

- `/` — Event console
- `/events` — Event archive
- `/audit` — Review history

## Try it

Import the sample twice. The first batch produces two alerts. The second adds no events. Enter a review note and classify an alert.

## Architecture

- server.py serves the frontend and JSON API over loopback.
- service.py implements application logic. schema.sql creates version 1 tables in local-data/sentinel.db on startup.
- ui.html, app.js and style.css provide the separate frontend.
- Read current state with GET /api/state. Send JSON via POST to /api/events, /api/reviews. See test_api.py for examples.
- Run **python -m unittest -v** for real HTTP tests against temporary databases and **node --check app.js** for syntax checks.

## Boundaries

Single-user development server with no accounts, TLS or production isolation. Keep it on loopback. Use trusted sample data. Local data persists unencrypted across restarts. Do not commit local data or environments.

Three failures or ten requests within 60 seconds trigger fixed scores of 75 or 55. Accepted kinds are login_failure, login_success and api_request. Late events can affect grouping. No blocking, live access or external monitoring. Use pseudonyms.

## Next milestone

Measure precision on representative logs and add retention controls.

## Previous demo

The earlier standalone prototype remains in index.html with node test.mjs for its original smoke tests. It runs independently and does not use the new API. Use **python server.py** for the full local version.

## Release boundary

The Python server is the entry point for the local product. The legacy index.html is a separate browser example. Do not expose the loopback development server to public traffic. A public release requires user isolation, resource quotas, persistent storage, backups and monitoring.

Run `python -m unittest -v` and `node --check pages.js` before review.

## Browser unfinished-work recovery

Unsubmitted event JSON and review notes recover after reload. A successful import or review clears its matching draft. Clear an individual review note to discard it; Discard draft resets event intake only. Drafts are unencrypted, local to the browser profile and not synced. Simultaneous edits to the same draft in multiple tabs may replace each other. Clear local data removes drafts as well as submitted records. Use only non-sensitive sample data.
