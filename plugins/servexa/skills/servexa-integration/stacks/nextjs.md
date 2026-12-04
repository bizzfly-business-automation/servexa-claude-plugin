# Next.js playbook

Follow `generic.md`; these are the Next.js specifics.

- **Server only**: every Servexa call lives in server code (route handlers under `app/api/**`, server actions, or `lib/servexa/*.server.ts` marked `import 'server-only'`). The key must never reach a client component or `NEXT_PUBLIC_*`.
- **Settings**: use the project's database (Prisma/Drizzle/etc.) for the single settings row; encrypt secrets; the admin page is a server component or a client form posting to a protected route handler.
- **Authorisation**: check the Super Admin role on the server in every handler and server action (middleware alone is not enough); the settings GET returns `keySet: boolean`, never the key.
- **Webhook**: in a route handler read `await req.text()` (raw body) before parsing; verify the HMAC; de-duplicate `eventId`.
- **Connect Support page**: `app/(app)/support/page.tsx` (`export const metadata = { title: 'Connect Support' }`) with a client component that, after the config route answers `available`, loads the widget script and calls `ServexaChat.mount(ref.current, …)` without `title` in a `useEffect` (keep the returned `{ destroy }` and call it on unmount). One nav entry labelled "Connect Support". No ticket/suggestion pages of your own (A5a).
- **Login pages** (`/login`, `/register`, `/forgot-password`, activation and OTP): no report card, link or form; only the widget's floating launcher in guest mode, from a client component in the auth layout (A5a, N11).
- **Chat**: a server route that looks up the integration config (cache with `unstable_cache`/`revalidate` of a minute), and a client component that loads only the returned widget URL after the user is signed in. Mount it once in the signed-in layout (not per page) and never pass `guest` there. Call `window.ServexaChat?.destroy()` before `signOut()` / `router.push('/login')` in the logout handler, in the session-expired path (NextAuth `useSession` turning `unauthenticated`, a fetch wrapper's 401), on an account switch and at the end of an impersonation. A server action or route handler that logs out and `redirect()`s cannot reach the browser: call `destroy()` in the client component that triggers it, before the call (`generic.md`, "Chat login lifecycle").
- **Tests**: the project's runner (Vitest/Jest) for the client and handlers; Playwright only if the repository already uses it.
