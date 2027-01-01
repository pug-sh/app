---
paths:
  - "src/network/**"
  - "src/api/rpc.ts"
  - "src/lib/rpc-error*"
  - "src/lib/error-reasons.ts"
  - "src/analytics/sentry*"
  - "buf.gen.yaml"
---

# Requests and errors

`src/network/transport.ts` builds three transports: `transportAtom`, `publicTransportAtom` (no credentials: the auth service and shared dashboards) and the refresh client's own. Interceptors, outermost first:

1. `trackChanges` remembers each change until it is answered, so a deploy's reload can wait for it (`deploy.md`).
2. `refuseVisits` stops a request that filters by visits (`PROPERTY_SOURCE_SESSION_ENTRY` or `_EXIT`) where the server is from before such filters. That server drops the source and answers with a number that isn't true under the filter's name. It asks `CheckCompatibility` once, with the first such request, and `useLacksVisits` tells a page the same.
3. `authBearer`, on `transportAtom` only, adds the JWT and refreshes an expired one first.
4. `protovalidate` checks a save before it is sent.
5. `reportFaults` is innermost, so it sees what fetch and the server return. An error that an interceptor further out throws by itself never reaches Sentry, so `refuseVisits` lets a message that can't be encoded through to the transport.

## Token refresh

- **A refresh holds the `pug-refresh` Web Lock and reads both tokens from storage once it has it.** The server forgives one repeat of a refresh token, within a minute of its rotation, and revokes the whole session on any other. The lock keeps a third tab, or a long wait, from ending the session.
- The forgiven repeat is for an answer lost on the way: a refresh times out at 15 s and asks once more, inside the lock. Without a secure context (self-hosted on plain http) there is no lock, and tabs rely on that repeat alone.

## Checking a save

- A violation throws `Code.Unknown`, and `rpcErrorMessage` swaps it for the caller's wording, as it does the server's own `validation error`: both name proto fields.
- Streams, reads, the session's own calls, the test of an idea and a shared page's password (`UNCHECKED`) skip the check. Sign-out has to: waiting for the engine, it was never sent from a tab closed too soon, and the session stayed live.
- **The rules engine loads with the first save** (`loadValidator`), because starting it holds a page up. Pages with filter controls import it and load it with the page. Nothing on the Overview or in the shell may: `rules-engine.test.tsx` fails if it loads there.
- When the engine can't be had, the save goes out unchecked and the server's own check stands.
- **A rule can only name an enum from a file in `validationRegistry`** (`network/validator.ts`). A missing file fails as `unresolved attribute`, and only on the inputs that reach it. `transport.test.ts` walks every generated rule: when it fails after `bun run generate`, add the file it names.
- `bun run generate` needs its `--include-imports` flag, or the types the protos depend on (`buf/validate`, `common/v1`) are missing.

## Wording an error

- **The app words the server's reasons itself** (`lib/error-reasons.ts`). The server writes in English, for whoever calls the API. A reason without words shows the server's text, except that `rpcErrorMessage` gives Internal, Unknown and `validation error` the caller's wording.
- **A timeout and a proxy's 502 or 503 have no reason**, so `rpcErrorMessage` words them by their code. Connect gives up in the browser, and the server stops a query sooner, with `QUERY_OUT_OF_TIME`. A proxy's other answers get the caller's wording.
- A chart has no wording of its own to fall back on, so `useDebouncedQuery` says that the server couldn't be reached, that it is too old for this kind of chart, or that something went wrong. The code is in the console.
- `DOMAIN_VERIFICATION_FAILED`, `SSO_CONNECTION_IN_USE` and `INVALID_INSIGHT_QUERY` have no words on purpose: the server's text names the domain, or what is wrong with the query. To word one, the app needs that value as a field. `DOMAIN_VERIFICATION_FAILED` has it, in a `PreconditionFailure` detail, and must name the domain: a switch under "People on your domains" checks every verified one.
- One reason can cover two situations: `CANNOT_REMOVE_LAST_ADMIN` answers a removal and someone leaving. Read each place the backend raises it before changing its words.
- A failed request for the event or property list (a filter picker's, the Overview's) says only that it failed. The words for `QUERY_TOO_MUCH_MEMORY` advise a shorter time range, which that request doesn't have.

## Error reporting

- `reportError` (`analytics/sentry.ts`) sends an error unless the browser is offline, or it is a ConnectError outside `FAULTS`. Any other code is an answer the server meant to give, or a cancelled call. `Unavailable` is reported although a few are deliberate (the demo switched off, a sign-in provider down), because a proxy's 503 looks the same.
- **The transport reports requests itself**: one that failed, and a save the check refused, since forms check their input first and a refusal there means one let bad input through.
- **A screen can report the same error object again at no cost**, since Sentry skips an object it has seen. Wrapping a ConnectError in a new one counts it twice.
- One failure reaches Sentry only through a screen's report: a stream's error after its response (the Profiles list).
- **A request that got no answer is one Sentry issue, whichever call made it.** Fetch never says why: the visitor's network, an extension, or a proxy's error page without CORS headers. A trickle on that issue is visitors' networks, and a spike is an outage.
- A refusal the user can act on is shown and not reported, as `ExportRefused` (`lib/capture-chart.ts`) is.
