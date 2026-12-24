---
paths:
  - "src/network/**"
  - "src/api/rpc.ts"
  - "src/lib/rpc-error*"
  - "src/analytics/sentry*"
  - "buf.gen.yaml"
---

# Requests and errors

`src/network/transport.ts` builds three transports: `transportAtom`, `publicTransportAtom` (no credentials: the auth service and shared dashboards) and the refresh client's own. Interceptors, outermost first:

1. `trackChanges` remembers each change until it is answered, so a deploy's reload can wait for it (`deploy.md`).
2. `authBearer`, on `transportAtom` only, adds the JWT and refreshes an expired one first.
3. `protovalidate` checks a save before it is sent.
4. `reportFaults` is innermost, so it sees what fetch and the server return.

## Token refresh

- **A refresh holds the `pug-refresh` Web Lock and reads both tokens from storage once it has it.** The server forgives one repeat of a refresh token, within a minute of its rotation, and revokes the whole session on any other. The lock keeps a third tab, or a long wait, from ending the session.
- The forgiven repeat is for an answer lost on the way: a refresh times out at 15 s and asks once more, inside the lock. Without a secure context (self-hosted on plain http) there is no lock, and tabs rely on that repeat alone.

## Checking a save

- A violation throws `Code.Unknown`, and `rpcErrorMessage` swaps it for the caller's wording, as it does the server's own `validation error`: both name proto fields.
- Streams, reads and the session's own calls (`UNCHECKED`) skip the check. Sign-out has to: waiting for the engine, it was never sent from a tab closed too soon, and the session stayed live.
- **The rules engine loads with the first save** (`loadValidator`), because starting it holds a page up. Pages with filter controls import it and load it with the page. Nothing on the Overview or in the shell may: `rules-engine.test.tsx` fails if it loads there.
- When the engine can't be had, the save goes out unchecked and the server's own check stands.
- **A rule can only name an enum from a file in `validationRegistry`** (`network/validator.ts`). A missing file fails as `unresolved attribute`, and only on the inputs that reach it. `transport.test.ts` walks every generated rule: when it fails after `bun run generate`, add the file it names.
- `bun run generate` needs its `--include-imports` flag, or the types the protos depend on (`buf/validate`, `common/v1`) are missing.

## Error reporting

- `reportError` (`analytics/sentry.ts`) sends an error unless the browser is offline, or it is a ConnectError outside `FAULTS`. Any other code is an answer the server meant to give, or a cancelled call. `Unavailable` is reported although a few are deliberate (the demo switched off, a sign-in provider down), because a proxy's 503 looks the same.
- **The transport reports requests itself**: one that failed, and a save the check refused, since forms check their input first and a refusal there means one let bad input through.
- **A screen can report the same error object again at no cost**, since Sentry skips an object it has seen. Wrapping a ConnectError in a new one counts it twice.
- One failure reaches Sentry only through a screen's report: a stream's error after its response (the Profiles list).
- **A request that got no answer is one Sentry issue, whichever call made it.** Fetch never says why: the visitor's network, an extension, or a proxy's error page without CORS headers. A trickle on that issue is visitors' networks, and a spike is an outage.
- A refusal the user can act on is shown and not reported, as `ExportRefused` (`lib/capture-chart.ts`) is.
