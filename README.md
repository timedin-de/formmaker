# FormMaker

A visual, no-code style form builder with a live **designer**, a **runner** for respondents, and a **results** view with spreadsheets. Design a form, preview it exactly as respondents see it, share a link, and collect submissions — served by a small Express API.

Built with Angular 22 + Angular Material 22 on the frontend and a TypeScript Express backend with TypeORM persistence.

## What it can do

- **Visual form designer** — build multi-page forms by dragging nothing at all: pick a field from the palette and tune it in the property panel.
- **16 field types**
  - Basic (10): short text, long text, number, yes/no, single choice, dropdown, multiple choice, date, time, date-time
  - Advanced (3): rating scale, file upload, signature pad
  - Layout (3): section heading, question group, text display
- **Live runner** — respondents fill the form with real Material controls, page-by-page navigation, and validation with per-field messages.
- **Share links** — copy a public `/runner/:id` link straight from the landing page; after submit, respondents get a thank-you screen with a **downloadable PDF receipt**.
- **Results** — every submission stored server-side; view them side by side and export to **CSV**, **Excel (xlsx)**, or a **PDF summary** (or email a summary), and delete single submissions or clear all.

## Advanced features

- **Page logic** — show or hide whole pages via a visual condition builder ("all / any" conditions, nested groups, literals, ranges, and references to other fields).
- **Field visibility** — every field can show/hide conditionally, again with the same visual condition editor.
- **Default values** — static values, computed expressions (`now()`, `concat('A','B')`), or copy the value from another field.
- **Calculated fields** — number fields with formulas over other fields (e.g. `(a * b) / 100`).
- **Validation rules** — required, length bounds, min/max, between, regex patterns, date ranges, integers, email/url/phone, file-type and file-count/size rules, plus fully custom expressions — each with a custom error message.
- **Groups** — nest questions inside collapsible groups.
- **Field layout** — full / half / third widths so multi-column forms are possible.
- **Uploads & signatures** — file fields enforce file count, size and file type rules; signatures are captured on a device-pixel-correct signature pad.
- **Markdown titles & descriptions** — question labels, page titles/subtitles and descriptions are rendered as Markdown (**bold**, _italic_, `code`, lists, links) with `markdown-it`; block formatting (paragraphs, lists, headings) works in descriptions.
- **Draft autosave** — a respondent's answers are restored if they reload, cleared on submit or reset.
- **Import / export** — save forms to JSON and re-import them (with schema validation) to continue editing.
- **i18n** — the whole UI ships in English and German (auto-detected, or toggled manually).
- **Persistence** — forms, submissions, uploaded files, users, and durable sessions are stored server-side through TypeORM. SQLite is the default; MySQL is supported through configuration. The browser keeps short-lived cached API responses and local respondent drafts to reduce repeated requests; it never treats that cache as an offline write store.

## Backend & auth

The Express API (`src/server/`) exposes:

- `POST /api/auth/login`, `POST /api/auth/register` — email/password login and self-registration. Self-registration is disabled by default (403); set `ALLOW_REGISTRATION=true` to enable it. New registrations receive the `editor` role; sessions are durable, expire after 24 hours, and their tokens are stored as hashes. Both `email` and `password` are required. Login answers `{ user }` and sets the session token as an `HttpOnly`, `SameSite=Strict` cookie (`formmaker_session`), which API clients send back with each request; there are no bearer tokens.
- `GET /api/auth/session`, `POST /api/auth/logout` — who is signed in (`{ user }`, `null` for nobody), and ending the session.
- `GET/POST /api/users`, `PATCH /api/users/:id` — administrator-only user provisioning; the patch updates email, role and/or password (a new password ends that user's sessions). Forms are isolated by owner; admins retain access to all forms.
- `GET /api/forms`, `GET/PATCH/DELETE /api/forms/:id` — form CRUD; the patch renames the form. `POST /api/forms` creates an empty form (`{ pageTitle? }`), `POST /api/forms/import` imports a full form definition as a new draft, with fresh ids for the form, its pages and its elements. Pages, elements, options and validation rules are changed through their own endpoints below `/api/forms/:id`.
- `GET/POST/DELETE /api/forms/:id/submissions[ /:submissionId]` — submissions per form. They are listed newest first in pages of `?limit=` (default 50, at most 500): `{ items, next?, total }`, where `next` is the `?cursor=` of the following page. A posted submission holds only the answers of editable questions: the server computes readonly ones from their defaults and rejects values sent for them (400). An optional `clientData` (`{ lang?, timeZone? }`: UI language `en`/`de`, IANA time zone) makes copies into text, date-time defaults such as `now()` and `dateDiff` in defaults and custom rules come out as the respondent saw them; it is not stored. Files are posted as base64 `dataUrl`s; answers and listings hold only their `id`, `name`, `size` and `mimeType`.
- `GET /api/forms/:id/submissions/:submissionId/files/:fileId` — downloads an uploaded file; for those who may manage the form.
- `GET /api/health` — liveness probe.

The first start creates an admin account `admin@formmaker.local` (override with `FORMMAKER_ADMIN_EMAIL`). Its password comes from `FORMMAKER_PASSWORD`; if that is unset or shorter than 8 characters, a random password is generated and printed to the server log.

SQLite is used by default at `src/server/data/formmaker.sqlite`. To use MySQL instead, set `DATABASE_PROVIDER=mysql` and `DATABASE_URL=mysql://user:password@host:3306/formmaker`. The schema is managed by TypeORM migrations in `src/server/migrations` (`synchronize` is never used). Pending migrations run automatically on startup; set `TYPEORM_MIGRATIONS_RUN=false` to apply them yourself with `npm run migration:run` (also `migration:revert` and `migration:generate -- src/server/migrations/<Name>`). Databases created before migrations existed are picked up automatically by the baseline migration.

## Tech stack

- Angular 22 (zoneless change detection, signals, new control flow, lazy routes)
- Angular Material 22 (Theming from Material 3 design tokens)
- NestJS 12 on Express 5 + `tsx` (TypeScript server with `cors`); legacy routes are being ported from Express routers to Nest modules
- `signature_pad` for capturing signatures
- `exceljs` for `.xlsx` export, `jspdf` for receipt/summary PDFs
- `markdown-it` for Markdown rendering of titles and descriptions
- Vitest + Playwright (3 browsers) for tests
- Docker (single-container deploy) optional

## Getting started

Requires Node 24 (≥ 24.22.1) or Node ≥ 26.15.1; Node 25 is not supported.

```bash
npm install
npm start               # UI on http://localhost:4200 (proxies /api) + API on http://localhost:3000
npm run start:frontend  # UI only
npm run start:api       # Nest/Express API only
```

Other scripts:

```bash
npm run lint        # ESLint
npm run typecheck   # tsc for app + specs
npm run typecheck:server  # tsc for the API
npm run test:ci     # unit tests (Vitest)
npm run e2e:install # install the Playwright browsers (once, before the first e2e run)
npm run e2e         # Playwright end-to-end tests (chromium/firefox/webkit)
npm run build       # production build into dist/
npm run check       # full gate: lint + format:check + typecheck (+server) + tests + build
```

## Structure

```
src/app/
  core/
    model/        # data model: forms, fields, values, validation
    engine/       # evaluation: values, conditions, validations, calculations, templates
    state/        # signal stores + FormsRepository (API client with offline fallback)
    export/       # JSON schema, CSV/Excel/PDF exporters, mail channel, file helpers
    auth/         # login service + route guard
    i18n/         # en/de translations + reactive I18nService
  landing/        # form list, share links, import, delete
  builder/        # designer UI: canvas, palette, property panel, condition editor
  runner/         # respondent view (incl. signature pad, PDF receipt, draft autosave)
  results/        # submissions & CSV/Excel/PDF/mail export
  login/          # password login screen
shared/model/     # element definitions, conditions, validation, values, submission
server/           # Nest + Express API: TypeORM datasource, entities, auth, user/form/submission endpoints (lives under src/)
e2e/              # Playwright specs + coverage collection
deploy/           # optional nginx reverse-proxy config
```

## Deployment

The simplest option is the included single-container Docker setup:

```bash
FORMMAKER_PASSWORD=secret docker compose up -d --build
```

The container serves both the built Angular SPA (with SPA fallback) and the API on port 3000; persist the SQLite database through a mounted volume, or configure MySQL via the environment variables above. Alternatively, serve the static `dist/` build with **nginx** and reverse-proxy `/api/` to the Node backend — see `deploy/nginx/form-maker.conf`.

The session cookie is only sent over https (browsers other than Safari also accept it on `http://localhost`). To sign in over plain http, e.g. on a local network, set `COOKIE_SECURE=false`. State-changing API requests from pages of another origin are rejected (403), except for the origins in `CORS_ORIGIN` (comma-separated). A reverse proxy should pass on the original `Host` header including the port, since it is compared with `Origin`.

API requests are rate limited per client IP over 15 minutes: `RATELIMIT` (default 300) for `/api`, and `RATELIMIT_AUTH` (default 20) for login and registration. Behind a reverse proxy, set `TRUST_PROXY` (e.g. `TRUST_PROXY=1` for one proxy hop) so the limits apply to the real client IP instead of the proxy's.

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first: pull requests
can only be merged after you have agreed to the [Contributor License Agreement](CLA.md).

## License

FormMaker is free software: you can redistribute it and/or modify it under the terms of the
[GNU Affero General Public License](LICENSE) as published by the Free Software Foundation,
either version 3 of the License, or (at your option) any later version
(`AGPL-3.0-or-later`).

If you run a modified version of FormMaker as a network service, the AGPL requires you to
offer its source code to the users of that service.

FormMaker is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY;
without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
See the [LICENSE](LICENSE) for details.

## How FormMaker is built

FormMaker is developed **with AI coding assistants**. They write a large share of the code,
the tests and the documentation. Nothing of it is merged unseen: a human maintainer plans
every change, reviews it, tests it and reworks it until it is right.

- **Planned first.** Features and fixes start as issues that describe the expected behavior
  and the acceptance criteria.
- **Reviewed.** Every change is reviewed by the maintainer, with automated code review as a
  second pair of eyes, and corrected where it falls short.
- **Tested.** CI runs linting, type checks, unit and server tests, the production build and
  Playwright end-to-end tests in three browsers, including accessibility checks. A change
  only lands when all of them pass.
- **Held to written rules.** The architecture and coding rules in [AGENTS.md](AGENTS.md)
  apply to humans and AI assistants alike.

FormMaker is still in beta, so expect some rough edges and changes to the form schema
between versions.
