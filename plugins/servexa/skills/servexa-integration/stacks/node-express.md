# Node + Express playbook

Follow `generic.md`; these are the Express specifics.

- **Client**: a `servexaClient.ts` using the built-in `fetch` (Node 18+) with `AbortSignal.timeout`, or the project's existing HTTP client if it has one. `baseUrl = settings.baseUrl ?? process.env.SERVEXA_BASE_URL`; strip a trailing slash; join paths with a helper so `/api/v1` is never doubled.
- **Settings**: a table/collection `integration_settings` (single row). Encrypt the key and webhook secret with the project's existing encryption helper or Node `crypto` AES-256-GCM using a key from the deployment secrets; if the project has no secret store, ask the user where the master key should live before writing code.
- **Authorisation**: an `requireSuperAdmin` middleware on `GET/PUT /admin/servexa-integration`; the GET returns `{ keySet: boolean, ... }` never the key.
- **Webhook**: mount `express.raw({ type: 'application/json' })` on the webhook route **before** any `express.json()` so the signature is checked over the exact bytes; `crypto.timingSafeEqual` for the comparison; keep a small table of processed `eventId`s.
- **Connect Support page**: one template (`/support`, `<title>Connect Support</title>` and the same heading) with one element and a script that calls `ServexaChat.mount('#support', …)` without `title` once the chat-config route answers `available` (A5a, N33c); one nav entry labelled "Connect Support"; no ticket/suggestion forms of your own.
- **Login pages**: no report card, link or form (remove one that exists); the login template only initialises the widget in guest mode (A5a, N11).
- **Chat**: the config and session routes of `generic.md`; the session route answers `401` when there is no session. Server-rendered logout (`POST /logout` → `req.session.destroy()` → `res.redirect('/login')`) cannot reach the widget: add `onsubmit="window.ServexaChat && ServexaChat.destroy()"` (or the click handler of a logout link) in the layout template, and the same call where the front end handles an expired session (a 401 from `fetch`/axios, an idle timer) before it redirects. Signed-in templates never pass `guest`; the login template does (`generic.md`, "Chat login lifecycle").
- **Tests**: `supertest` for the admin routes and the webhook; a local fake Servexa (`http.createServer`) for the client.
