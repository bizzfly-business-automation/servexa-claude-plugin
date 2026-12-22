# Provisioning endpoint report: what the Servexa plugin must generate

**Audience:** engineers of the Servexa Claude/Codex plugin (`servexa-claude-plugin` repository), who maintain the code the plugin generates in
a connected application.
**Status:** the Servexa side is built (pull request #296; guide revision 72 / v2.21.0, paragraph **A46.2a** of section A46). It is not deployed
yet. The plugin side described here is not built.
**Related:** the provisioning endpoint itself (guide A46.1–A46.6, `POST /integrations/provisioning/push`), which the plugin already generates
when `provisioning.available` is `true`. This document only adds one outgoing call to that generated code.

Anything marked **MUST** is required so that Servexa and the generated code agree.

---

## 1. Why

Today a Servexa Super Admin has to ask each application for its provisioning URL and type it into Settings › Config provisioning. Many
products run one Servexa application per tenant (for example a hotel platform with one application per hotel), so that means one address
per tenant, typed by hand.

With this change, the generated code tells Servexa its own address. When the Super Admin selects the application, the URL is already
filled in. The Super Admin confirms it once by saving it. Servexa never sends to an address it has not saved, so the report is a
suggestion, never a redirect.

The provisioning **secret** is not part of this. It is still entered by hand on both sides (A46.2): the report's only credential is the
integration key, and a push carries secrets, so the secret cannot travel with it.

---

## 2. When to generate it

Generate the report call **only** when both are true in the live contract:

1. `GET /integrations/capabilities` → `provisioning.available` is `true` (the existing gate for the endpoint), **and**
2. `provisioning.endpointReportPath` is present (it is `"/integrations/provisioning/endpoint"`).

An older Servexa (guide revision 71 or earlier) has no `endpointReportPath` and no route: generate nothing and keep the current behaviour
(the Super Admin types the URL). Do not hard-code the path: use `endpointReportPath` from capabilities, or read
`PUT /integrations/provisioning/endpoint` from `servexa_get_contract area=provisioning`. The plugin already puts every
`/integrations/provisioning*` path in the `provisioning` area.

---

## 3. The request — **MUST**

```
PUT {SERVEXA_BASE_URL}/integrations/provisioning/endpoint
Authorization: Bearer <the application's integration key>
Content-Type: application/json

{ "url": "https://app.example.com/servexa/provision-config" }
```

- `url` is the **full public address** of the generated provisioning endpoint, exactly as Servexa must call it:
  - `https://`; `http://` is accepted only for `localhost` / `127.0.0.1` / `[::1]` when Servexa is not in production;
  - no user name or password, no `?` and no `#`, no spaces, at most 2048 characters;
  - the **final** address: Servexa follows no redirect, so do not report an address behind a redirect (e.g. `http` → `https`, a missing
    trailing slash rewritten by the framework).
- Build it from the application's own configured public origin (the setting the application already uses for links in its emails) plus
  the route path the plugin generated. Never from the incoming request's `Host` header.
- The credential is the integration key, the same as `POST /integrations/tickets`. Send it from the **backend only**.
- No project id, tenant name or user in the body, headers or `User-Agent`: the key says which application it is.
- The key is accepted in every connection state except revoked: KEY_GENERATED, PENDING, REJECTED and ACTIVE. So the report may run before
  Servexa's administrator approves the connection.

### 3.1 Answers

Like Servexa's other JSON routes, a success is wrapped: `{ "success": true, "data": <answer> }` — read `data`.

| Status | Body | What the generated code does |
|---|---|---|
| `200` | `data` = `{ "url": "<as stored>", "reportedAt": "<ISO time>", "confirmed": <bool> }` | Done. Store `confirmed` and `reportedAt` for the page (§5). |
| `400` | `{ "success": false, "message": "<reason>", "code": "PROVISIONING_URL_INVALID" }` (or a validation message without `code` for a missing / non-string `url`) | Do not retry. Log the reason (never the key) and show it on the page: the configured public origin is wrong. |
| `401` | missing, unknown, revoked or errored key | Do not retry until the key changes. Show "Servexa did not accept the integration key". |
| `429` | more than 10 calls a minute **for this application** | Wait (honour `Retry-After` if present), then try once more. |
| `5xx`, timeout, network error | — | Retry later with backoff (e.g. 1 min, 5 min, 30 min, then once a day). Never block start-up. |

`confirmed: true` means Servexa's Super Admin saved this same address, so pushes go to it. `confirmed: false` means it waits for them:
nothing is saved yet, or Servexa still has an older saved address.

---

## 4. When to call it — **MUST**

- **At start-up** (or once after each deploy), in the background, after the endpoint's route is registered. Never in the request path of a
  user, and never blocking the server from starting.
- **Whenever the address changes**: the public origin setting is edited, or the route path changes.
- Calling again with the same address is safe: Servexa only refreshes `reportedAt` and writes no audit row. There is no need to call it on a
  timer; once a day at most if the code has no reliable "after deploy" hook.
- **Multi-tenant products:** when each tenant is its own Servexa application (its own integration key), report **once per tenant, with
  that tenant's key and that tenant's address**. One server reporting for many tenants is expected; the 10-a-minute limit is counted per
  application, not per IP. Spread a very large tenant list over a few minutes rather than all at once.
- **Report even while the application's own "Allow Servexa to push configuration" switch is off.** The report only fills
  in Servexa's form; your endpoint still answers `403` while your switch is off (A46.4 step 3). Reporting early lets both Super Admins set
  it up in either order.

---

## 5. The "Servexa Integration" page

Next to the existing provisioning switch and secret field, show one line from the last report:

- `confirmed: true` → "Servexa sends to this address: `<url>`."
- `confirmed: false` → "Reported to Servexa on `<reportedAt>`. Waiting for Servexa's Super Admin to confirm the address."
- last attempt failed → the reason from §3.1, and a **Report again** button that runs the same call.

`GET /integrations/capabilities` → `provisioning.reportedUrl` / `reportedUrlConfirmed` give the same facts, so the page can refresh them
without a second report. Never show the integration key or the provisioning secret.

---

## 6. Security checklist (plugin side)

- [ ] The call runs only on the backend; the integration key never reaches a browser, a log line or an error message.
- [ ] The reported address comes from configuration, never from a request header.
- [ ] Only `https://` is reported in production builds.
- [ ] A failed report never stops the application or its endpoint from working.
- [ ] The generated endpoint is unchanged: signature and timestamp check first, its own switch, push-id de-duplication, allow-list (A46.4).

---

## 7. Tests the generated code should come with

1. Start-up reports the configured address once, with the key in `Authorization`, the body `{ "url" }` and nothing else.
2. A `200` with `confirmed: false`, then `true`, is shown on the page as described in §5.
3. `400` is not retried and the reason is shown; `401` is not retried; `429` and `5xx` are retried later; none of them blocks start-up.
4. Changing the public origin reports the new address.
5. Multi-tenant: two tenants report two addresses, each with its own key.
6. No log line or response contains the key.

---

## 8. Follow-ups in the plugin repository

1. `mcp-src/test/fixtures/guide-section-ids.json`: no new section id. A46.2a is a paragraph inside section **A46**, not a heading; the new
   changelog section is `h-revision-72-2026-12-22-v2-21-0`. Refresh the fixture from a Servexa that serves revision 72.
2. The skill's provisioning rule (rule 14): add "report the endpoint's address with `PUT /integrations/provisioning/endpoint` (A46.2a)"
   and cite A46.
3. `/servexa:update` on an application that already has the endpoint (built against revision 71): add the report call only (§2–§5),
   leaving the endpoint as it is.
4. Release a new plugin version, and only then ask applications to run `/servexa:update`. Servexa must already be deployed with revision 72;
   otherwise §2 generates nothing.

---

## 9. End-to-end (happy path, one hotel)

1. Servexa with guide revision 72 is deployed. The hotel application runs `/servexa:update` with the new plugin version. The endpoint exists, and
   the report call is added.
2. The hotel's backend starts and calls `PUT /integrations/provisioning/endpoint` with its key and
   `https://hotel-a.example.com/servexa/provision-config`. Servexa answers `200 { confirmed: false }`.
3. Servexa's Super Admin selects the hotel on Settings › Config provisioning. The URL is already filled in ("Reported by the application").
   They generate the secret, save, and give the secret to the hotel's Super Admin, who enters it on the "Servexa Integration" page and
   switches provisioning on.
4. The hotel's page now shows "Servexa sends to this address" (`reportedUrlConfirmed: true`). Pushes work as described in A46.
5. Later the hotel moves to a new domain. Its backend reports the new address; Servexa shows "The application reported a new address" with
   **Use this address**. Pushes keep going to the old address until the Super Admin uses the new one and saves.
