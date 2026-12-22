# NestJS playbook

Follow `generic.md`; these are the NestJS specifics.

- **Module**: `ServexaIntegrationModule` with `ServexaClientService`, `ServexaSettingsService`, `ServexaWebhookController` (optional), `ServexaAdminController`. Import `HttpModule` or use global `fetch`; do not add a second HTTP library if the project has one.
- **Settings**: a TypeORM/Prisma entity for the single settings row; encrypt secrets with the project's existing crypto service. `ConfigService` supplies only the fallback `SERVEXA_BASE_URL`.
- **Authorisation**: reuse the project's role guard (`@Roles('SUPER_ADMIN')` or its permission decorator) on the admin controller; never expose the key in a response DTO (use `@Exclude()` / a view DTO).
- **Webhook**: enable `rawBody: true` in `NestFactory.create` and read `req.rawBody`; verify in a guard; de-duplicate `eventId` in the database.
- **Remote config provisioning** (optional): a `ServexaProvisioningController` reading `req.rawBody` (same `rawBody: true`); a `ProvisioningSignatureGuard` verifies the HMAC against the provisioning secret and de-duplicates the push id in the database, and a `ProvisioningEnabledGuard` returns `403` while the toggle is off. The handler writes the allow-listed fields through `ServexaSettingsService` (normalise and require https for the Base URL, reject unknown fields), audits the push, and returns a view DTO of changed field names only (`@Exclude()` every secret).
- **DTOs**: mirror the contract's request rules (`class-validator` decorators) for any body your application accepts that it then forwards; for Servexa's own request bodies use the OpenAPI-generated types.
- **Connect Support page**: the front end's one page named "Connect Support" mounts the widget (`ServexaChat.mount`, no `title`, A5a); the NestJS side only serves the chat-config and session routes. No ticket/suggestion controllers for a user-facing form, no pre-login report route.
- **Chat**: the config and session routes of `generic.md` in a controller behind the project's auth guard (the session route answers `401` without a session). NestJS logs out on the server; the widget lives in the front end, so wire `window.ServexaChat?.destroy()` there: before the logout request and the redirect to login, in the HTTP interceptor that handles an expired session (401), on an account switch and at the end of an impersonation (`generic.md`, "Chat login lifecycle").
- **Tests**: Jest + `@nestjs/testing`; override the HTTP layer with a fake Servexa; one e2e for the admin guard.
