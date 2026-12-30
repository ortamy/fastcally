# FastCally

Private, account-free, one-to-one browser video calls. This is an alpha intended
for people who already trust one another, not a public conferencing service.

## Run locally

```sh
npm ci
npm start
```

Open http://localhost:3000. Create a call, share the one-time invite code or QR
with your intended partner, and have them join. Remote devices need HTTPS
(see [tunnel guidance](instructions/NGROK.md)); set APP_ORIGIN to the exact
public HTTPS origin when using a reverse proxy. No account is needed. WebRTC
media is peer-to-peer; the Socket.IO application handles signaling only.

## Security model

- Cryptographically generated 128-bit invitation, valid for ten minutes and
  accepted once. It is shared by the caller and is a bearer credential; do not
  post it publicly. QR invitation data is in a URL fragment, not the HTTP query.
- Each participant receives an independent 128-bit resume credential, held in
  page memory, not in the share link or localStorage. Socket reconnection may
  reclaim its vacant slot for 45 seconds; a full page reload is not guaranteed.
- Signaling is forwarded only between the exact paired sockets. Session
  membership is enforced server-side. Untrusted browser origins are denied.
- The quota is 12 create/join/rejoin attempts per transport IP per minute, with
  bounded in-memory tracking. A tunnel/proxy may put its users in one shared
  quota. Do not trust arbitrary forwarded-address headers.
- Monitoring is disabled unless MONITOR_TOKEN is set to a random secret of at
  least 32 characters. Set the same token in the monitor client's environment;
  optional FASTCALLY_URL defaults to http://localhost:3000. The authenticated
  /monitor namespace emits only opaque monitor IDs, counts and creation times.
- First-party served pinned JS; no third-party CDN scripts on call pages.

Not independently audited; no guarantee against a malicious server/operator,
a compromised device, or a forwarded invite. No recording or persistent
accounts were added. Both peers must trust the app's TLS endpoint. STUN-only
may fail on restrictive NAT/networks; a TURN service is not provisioned.
State is process-local, so multiple instances/restarts do not preserve calls.
Do not claim universal connectivity or publish a large-scale deployment
before real cross-network testing and a privacy/security review.

## Tests

```sh
npm test
npm run lint
```

Regression tests run against real loopback Socket.IO clients, exercising invite
expiry and one-use, identity-bound reconnect, signaling isolation, rate-limit,
monitor authentication and browser-origin restrictions.

GitHub Actions runs the same locked install, syntax check and regression tests
for pull requests into main and pushes to main on a public Ubuntu runner.
The workflow is read-only and does not deploy anything.

## Telegram Mini App

The same alpha application has a dedicated `/miniapp` entry point for
Telegram. The normal browser version remains available at `/`.
The Mini App uses the official [Telegram Mini Apps SDK](https://core.telegram.org/bots/webapps)
only on that entry point (the root page still has no third-party JS),
follows Telegram's theme, stable viewport and system/content safe areas,
and uses Telegram's back button and close confirmation while a call is
active. It provides explicit copy-code and browser-fallback controls.
The invite remains one-use, expires after ten minutes and is not included
in a Telegram deep-link query parameter: the host copies the code, shares
it privately, and the guest pastes it in their own Mini App.
No Telegram account information, contact list, access token or initData
is transmitted to the FastCally server by the application. Telegram UI
state is not authentication; session security remains invite-based.

### Launch configuration (operator)

1. Host the Node process behind TLS on a real HTTPS domain with WebSocket
   forwarding. Set `APP_ORIGIN=https://your-domain.example` exactly;
   use a single running instance for process-local call state. The app
   URL is `https://your-domain.example/miniapp`, not a static GitHub
   Pages URL. The repository does not provision hosting or a bot.
2. In your existing Telegram bot's @BotFather settings, configure its
   Main Mini App and/or menu button with the exact HTTPS `/miniapp` URL
   (see [official bot settings](https://core.telegram.org/bots/features)).
   No bot token is needed in FastCally for this account-free prototype.
   Never put a token in front-end files or a public repository.
3. Open the bot's Mini App from Telegram on Android and iOS, grant media
   permission deliberately, create a session, copy the code to a trusted
   second person, and paste/join on the other device. Test Telegram
   Desktop and Telegram Web separately. Confirm video/audio, mute,
   back/cancel and hang-up, theme change, keyboard and safe areas.
4. On clients that do not expose camera/microphone WebRTC, use the
   explicit **Open in browser** control before creating or joining.
   It opens the ordinary HTTPS page and, if the guest has entered a
   valid code, uses the URL fragment (never a query string). An active
   session is not transferred into a different browser.

Telegram Web framing is allowed only at the Mini App route and only
for `https://web.telegram.org`; the normal browser page remains protected
by X-Frame-Options DENY. Telegram's own embedded client must still allow
camera/microphone (FastCally cannot override parent-frame or OS permission
policy). A native Telegram client can suspend the WebView in the
background; continuous background calling is not promised. TURN, real
cross-network call QA, public hosting, and the live bot registration
remain operator-dependent and are not provisioned by this PR.
