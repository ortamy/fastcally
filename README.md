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
