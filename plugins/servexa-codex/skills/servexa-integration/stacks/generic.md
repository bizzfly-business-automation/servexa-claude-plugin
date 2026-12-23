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
| Endpoint self-report (only when `provisioning.endpointReportPath` is present) | A background, non-blocking call at start-up (and whenever the address changes) that tells Servexa this endpoint's own public address: `PUT /integrations/provisioning/endpoint` with the Bearer integration key and body `{ "url" }`. The address is `SERVEXA_PROVISIONING_URL`, else the backend's own public-address setting plus the route path - never a request header, never an assumed `API_BASE_URL` - and a missing, `http://` or internal one is refused with the setting to change named. Idempotent; retry 429/5xx, never 400/401/405; a failure never blocks start-up. Store the outcome for the page. One report per tenant (with that tenant's key) in multi-tenant products. Details: "Endpoint self-report" below. |
| Login pages | **Nothing of the application's own** - no "Report an Issue" / "Can't access your account?" card, button, link or form (remove one that exists, A5a). Only the widget's floating launcher in guest mode (`init` with `guest: { publicIssueCode }`), while guest Chat is available (N27). |
| Chat (optional) | Server route that looks up the public integration config (cached, validated, fail closed) and a session route that exchanges the signed-in user for a chat session token. In the browser: `init` with `getSessionToken` on signed-in pages (never `guest`), `guest` only on the login page, and `window.ServexaChat?.destroy()` before navigating in every logout, session-expiry, account-switch and impersonation-end path (SKILL rule 11, N33.3). |

## Chat login lifecycle (when chat is built)

List every place the application ends or changes a login before writing code - they differ per application: the logout button or form (client-side or a full-page `POST /logout` answered with a redirect), the session-expired handling (an HTTP 401 interceptor, an idle or token-expiry timer, a "your session expired" page), an account / tenant switch, the end of an impersonation, and any forced logout (password change, account disabled). Wire `window.ServexaChat?.destroy()` as the first statement of each client-side one, before the redirect or the form submission. A logout that happens only on the server has no client hook: the login page then ends the login by starting the widget with `guest` (N33a); say so in the report when the login page has no chat.

## Endpoint self-report (when built; guide A46.2a, A46.2b, A46.2c)

**Where the address comes from** (A46.2b). One function builds it, and the start-up task, the "Report again" button and the page all use it:

1. `SERVEXA_PROVISIONING_URL`, when set: the full public address of the endpoint, path included. It always wins.
2. Otherwise the setting the backend **already uses for its own public address** - the one in the links of its emails, its webhook or OAuth callback URLs - plus the generated route path. The audit names that setting (`PUBLIC_ORIGIN`); use that name. Do **not** assume `API_BASE_URL`, `APP_URL` or `BASE_URL`: in the first application to try this, `API_BASE_URL` was empty or an internal `http://` address and nothing was ever sent. If the repository has no such setting, use `SERVEXA_PROVISIONING_URL` alone.
3. **Refuse, and send nothing**, when the value is missing; `http://` in production; internal - a host without a dot (a container or service name such as `api` or `backend`), a `.local` / `.internal` / `.svc` / `.cluster.local` host, a private or link-local IP (`10.`, `172.16-31.`, `192.168.`, `169.254.`, `fc00::/7`, `fe80::/10`), or `localhost` / `127.0.0.1` / `[::1]` in production; or not a valid report address (a user name or password, `?`, `#`, spaces, more than 2048 characters). `http://localhost` is allowed only outside production. Then show the fix **by name**, on the page and in one log line (without the key): "Set `SERVEXA_PROVISIONING_URL` to the public https:// address of this endpoint (e.g. `https://api.example.com/servexa/provision-config`), or set `<the setting read>` to this backend's public https:// address, then restart." Put the name of the setting actually read in place of `<the setting read>`. Never only "must be an https:// address".
4. Report the **final** address: Servexa follows no redirect, so match the route's exact path (trailing slash included) and scheme.

**When setup or update builds it** - before finishing, work the address out from the configuration the repository holds (`.env.example`, `.env*` files, deployment files: Docker Compose, Kubernetes, Helm values, platform config). Read only the names and the shape of the values of the public-address setting and `SERVEXA_PROVISIONING_URL` - never print or copy any other value. If the address is missing, `http://` or internal, ask the developer for the backend's public https:// address, then add to `.env.example`:

```
# Public https:// address Servexa calls to push configuration (the provisioning endpoint, path included). Reported to Servexa at start-up.
SERVEXA_PROVISIONING_URL=https://api.example.com/servexa/provision-config
```

with the real path of the generated route, and name `SERVEXA_PROVISIONING_URL` (and the value the developer gave) in the report's deploy notes, so it is set on every environment. Never write a real secret into `.env.example`. The report must work on the first start after deploy, without anyone reading an error on the page.

**The call**: `PUT` the path from `endpointReportPath` on the Servexa client (Bearer integration key, `X-Servexa-Integrated-Revision`, a timeout), body `{ "url" }` only - no project id, tenant or user in the body, headers or `User-Agent`. Read the answer:

| Answer | Outcome stored for the page | Retry |
|---|---|---|
| `200` JSON, `data` = `{ url, reportedAt, confirmed }` | `confirmed` or `waiting`, with `url` and `reportedAt` | no |
| `400` (`code: PROVISIONING_URL_INVALID`, or a validation message) | `rejected` with Servexa's `message` | no |
| `401` | `key-refused`: "Servexa did not accept the integration key" | no, until the key changes |
| `405`, or any answer whose body is HTML (`Content-Type: text/html`, or a body starting with `<`) instead of JSON (A46.2c) | `wrong-servexa-url`: "`SERVEXA_BASE_URL` points to Servexa's website, not its API: use the API Base URL Servexa gave you (ending in `/api/v1`)" | no, until the Base URL changes |
| `429` | keep the previous outcome | once, after `Retry-After` (else a minute) |
| `5xx`, timeout, network error | `failed` with a short reason | backoff: 1 min, 5 min, 30 min, then once a day |

Check for `405` / HTML **before** treating a `4xx` as `400`/`401`: a website answers with an HTML error page. Run it in the background after the route is registered, never in a user's request and never blocking start-up; again when the address or the Base URL changes; once per tenant with that tenant's key and address (spread a long tenant list over a few minutes). Report even while the "Remote provisioning" toggle is off. Calling again with the same address is safe.

**On the "Servexa Integration" page**, next to the provisioning toggle and secret, one line from the stored outcome (refreshable from `provisioning.reportedUrl` / `reportedUrlConfirmed` in capabilities without a new report):

- `confirmed` - "Servexa sends to this address: `<url>`."
- `waiting` - "Reported to Servexa on `<reportedAt>`. Waiting for Servexa's Super Admin to confirm the address."
- not sent (step 3 above) - the message naming the setting to change, with the example address.
- `wrong-servexa-url` - the "website, not its API" message.
- `rejected`, `key-refused`, `failed` - the reason, and a **Report again** button that runs the same call (server-side, Super Admin only).

Never show the integration key or the provisioning secret.

**Existing report code** (built for revision 72, for example reading `API_BASE_URL` or another assumed origin): replace its address logic with the steps above, add the `405` / HTML check and the page lines, and do the setup-time check. Leave the provisioning endpoint itself unchanged.

## Types

Generate request/response types from `servexa_get_openapi` for the areas in use (`chat`, `auth`, and `tickets` / `features` only if the backend files records on its own). If the stack has no OpenAPI generator, write the types by hand from `servexa_get_contract` with `format: "full"` and check every body with `servexa_validate_payload`.

## Tests to add

- Client: sends the Bearer header and `X-Servexa-Integrated-Revision` equal to the constant, never a project id, retries 503 then succeeds, does not retry 400, surfaces a 401 as a "reconnect" state, never logs the key.
- Idempotency: the same record submitted twice yields one Servexa ticket.
- Panel: a non-Super-Admin cannot read or write the settings; a secret is never returned by the settings API.
- Webhook (if built): good signature accepted; wrong secret, tampered body, missing header, stale timestamp rejected; replayed `eventId` ignored.
- Remote config provisioning (if built): a correctly signed push updates the settings store and is audited; a wrong signature, tampered body, missing header, stale timestamp or replayed push id is rejected and applies nothing; a push is refused while the toggle is off; an unknown field or a non-https Base URL is rejected; no secret value appears in the response or the logs.
- Endpoint self-report (if built): start-up reports the configured address once with the key in `Authorization` and a body of only `{ "url" }`; a `200 { confirmed: false }` then `true` is reflected on the page; `400`/`401` are not retried and `429`/`5xx` are, and none blocks start-up; changing the public origin reports the new address; two tenants report two addresses each with its own key; no log line or response contains the key; `SERVEXA_PROVISIONING_URL` wins over the public-address setting; a missing, `http://` (production) or internal address (a service name, a private IP, `localhost` in production) sends nothing and the page names the setting to change; a `SERVEXA_BASE_URL` answering `405` or HTML shows the "website, not its API" message and is not retried.
- Connect Support page: its nav label, heading and browser-tab title are "Connect Support"; it renders the mount element for a signed-in user and the plain "not available" line when the chat config says unavailable; no ticket/suggestion form of the application's own is reachable.
- Login pages: no report card, link or form; with guest Chat available the widget is initialised with `guest` (and without `getSessionToken` when signed out).
- Chat (if built): signed-in pages call `init` without `guest`; each logout path, the session-expired redirect, an account switch and the end of an impersonation call `ServexaChat.destroy()` before navigating (spy on `window.ServexaChat.destroy` and assert it was called before the navigation / form submission); an ordinary route change does not call it.
