# Generic playbook (any stack)

Use this when no stack-specific playbook fits, and as the checklist the others refine.

## Layout to create (names follow the repository's own conventions)

| Part | Responsibility |
|---|---|
| `servexa` client module | One place that talks to Servexa: reads base URL + key from the settings store at call time, adds `Authorization: Bearer` and `X-Servexa-Integrated-Revision` (the `SERVEXA_INTEGRATED_REVISION` constant defined in this module), timeouts, retries (429/5xx), error taxonomy, envelope unwrap. Nothing else calls Servexa directly. |
| Settings store | Encrypted-at-rest (or the project's best equivalent) storage for the key and webhook secret; plain storage for Base URL and Public Issue Code. Write-only for secrets: the UI never reads a secret back, only "set / not set". |
| Super Admin page | "Servexa Integration": key (masked), Base URL, Public Issue Code, webhook secret (if used), Save & Connect, live status, Request / Retry Connection. Server-side authorisation by role, not just a hidden menu item. |
| Connect Support page | One page named exactly "Connect Support" (one nav entry with that label; the same heading and browser-tab title, A5a, A20) whose body is one element filled by `ServexaChat.mount(element, { apiBaseUrl, getSessionToken, theme })` with no `title` (N33c): chats, tickets with New ticket and replies, feature suggestions, files. No ticket or suggestion form, list or detail page of the application's own; no `helpCenter` / `reportIssue` options. With Chat unavailable (N27): one plain "Support is not available right now" line. |
| Server-to-server submissions (optional) | Only for records the backend files on its own (A6/A7): map the record id to `externalReferenceId`; never a user-facing form. |
| Webhook endpoint (optional) | Raw-body capture, HMAC check, timestamp tolerance, `eventId` de-duplication, 2xx fast, work queued. |
| Remote config provisioning endpoint (optional) | One inbound route that receives the integration configuration pushed by Servexa's Super Admin and writes it to the settings store. Off by default (a toggle on the Super Admin page is the opt-in and kill switch). Raw-body HMAC check against a **provisioning secret** (separate from the key), timestamp tolerance, push-id de-duplication - same shape as the webhook. Writes only an allow-list of fields (Base URL https+normalised, key, Public Issue Code, webhook secret, feature toggles); rejects unknown fields and a non-https Base URL, applying nothing. Never logs or echoes a secret; the 2xx response names only the changed fields. Every push written to a local audit log. |
| Endpoint self-report (only when `provisioning.endpointReportPath` is present) | A background, non-blocking call at start-up (and whenever the address changes) that tells Servexa this endpoint's own public address: `PUT /integrations/provisioning/endpoint` with the Bearer integration key and body `{ "url" }`, the URL built from the application's configured public origin (never a request header). Idempotent; retry 429/5xx, never 400/401; a failure never blocks start-up. Store the `confirmed` / `reportedAt` answer for the page. One report per tenant (with that tenant's key) in multi-tenant products. |
| Login pages | **Nothing of the application's own** - no "Report an Issue" / "Can't access your account?" card, button, link or form (remove one that exists, A5a). Only the widget's floating launcher in guest mode (`init` with `guest: { publicIssueCode }`), while guest Chat is available (N27). |
| Chat (optional) | Server route that looks up the public integration config (cached, validated, fail closed) and a session route that exchanges the signed-in user for a chat session token. In the browser: `init` with `getSessionToken` on signed-in pages (never `guest`), `guest` only on the login page, and `window.ServexaChat?.destroy()` before navigating in every logout, session-expiry, account-switch and impersonation-end path (SKILL rule 11, N33.3). |

## Chat login lifecycle (when chat is built)

List every place the application ends or changes a login before writing code - they differ per application: the logout button or form (client-side or a full-page `POST /logout` answered with a redirect), the session-expired handling (an HTTP 401 interceptor, an idle or token-expiry timer, a "your session expired" page), an account / tenant switch, the end of an impersonation, and any forced logout (password change, account disabled). Wire `window.ServexaChat?.destroy()` as the first statement of each client-side one, before the redirect or the form submission. A logout that happens only on the server has no client hook: the login page then ends the login by starting the widget with `guest` (N33a); say so in the report when the login page has no chat.

## Types

Generate request/response types from `servexa_get_openapi` for the areas in use (`chat`, `auth`, and `tickets` / `features` only if the backend files records on its own). If the stack has no OpenAPI generator, write the types by hand from `servexa_get_contract` with `format: "full"` and check every body with `servexa_validate_payload`.

## Tests to add

- Client: sends the Bearer header and `X-Servexa-Integrated-Revision` equal to the constant, never a project id, retries 503 then succeeds, does not retry 400, surfaces a 401 as a "reconnect" state, never logs the key.
- Idempotency: the same record submitted twice yields one Servexa ticket.
- Panel: a non-Super-Admin cannot read or write the settings; a secret is never returned by the settings API.
- Webhook (if built): good signature accepted; wrong secret, tampered body, missing header, stale timestamp rejected; replayed `eventId` ignored.
- Remote config provisioning (if built): a correctly signed push updates the settings store and is audited; a wrong signature, tampered body, missing header, stale timestamp or replayed push id is rejected and applies nothing; a push is refused while the toggle is off; an unknown field or a non-https Base URL is rejected; no secret value appears in the response or the logs.
- Endpoint self-report (if built): start-up reports the configured address once with the key in `Authorization` and a body of only `{ "url" }`; a `200 { confirmed: false }` then `true` is reflected on the page; `400`/`401` are not retried and `429`/`5xx` are, and none blocks start-up; changing the public origin reports the new address; two tenants report two addresses each with its own key; no log line or response contains the key.
- Connect Support page: its nav label, heading and browser-tab title are "Connect Support"; it renders the mount element for a signed-in user and the plain "not available" line when the chat config says unavailable; no ticket/suggestion form of the application's own is reachable.
- Login pages: no report card, link or form; with guest Chat available the widget is initialised with `guest` (and without `getSessionToken` when signed out).
- Chat (if built): signed-in pages call `init` without `guest`; each logout path, the session-expired redirect, an account switch and the end of an impersonation call `ServexaChat.destroy()` before navigating (spy on `window.ServexaChat.destroy` and assert it was called before the navigation / form submission); an ordinary route change does not call it.
