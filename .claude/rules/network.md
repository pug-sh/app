---
paths:
  - "src/network/**"
  - "src/api/rpc.ts"
  - "src/lib/rpc-error*"
  - "src/analytics/sentry*"
  - "buf.gen.yaml"
---

# Requests and errors

## ConnectRPC Transport

`src/network/transport.ts` builds three transports: `transportAtom`, `publicTransportAtom` (no credentials: the auth service and shared dashboards) and the refresh client's own. Interceptors, outermost first:

1. **trackChanges**: keeps every call that isn't a read, a token refresh included, until it is answered, for `changesAnswered` (see Files missing during a deploy).
2. **authBearer** (`transportAtom` only): sets the Authorization header from the JWT, refreshing an expired one first. No per-call `{ headers }` needed for auth. A refresh holds the `pug-refresh` Web Lock and reads both tokens from storage once it has it, so a tab that waited takes the pair the tab before it stored instead of presenting the token that tab spent. The server forgives one repeat of a refresh token, within a minute of its rotation, and revokes the whole session on any other: the lock is what keeps a third tab, or a long wait, from ending it. The forgiven repeat covers an answer lost on the way, so a refresh times out at 15 s and asks once more, inside the lock, after a failure that may have reached the server. It also covers a tab whose storage read runs ahead of the previous tab's write, which the lock alone can't rule out. Without a secure context (a self-hosted build on plain http) there is no lock, and tabs rely on that one repeat.
3. **protovalidate**: validates an outgoing save against its buf.validate constraints before sending. A violation throws `Code.Unknown`, which `rpcErrorMessage` swaps for the caller's wording, as it does the server's own `validation error`, which names proto fields and patterns. Streams, reads and the session's own calls (`UNCHECKED`, by the method's name) skip it, and the server alone checks them. Sign-out has to: waiting for the engine, it was never sent from a tab closed too soon, and the session stayed live.
4. **reportFaults**: innermost, so it sees what fetch and the server return, and reports a failure (see Error reporting).

For project-scoped endpoints (campaigns, insights), pass `{ headers }` from `projectHeaderAtom` which only contains `x-project-id`. Auth is automatic.

**The rules engine loads with the first save.** Starting it holds a page up for about 90 ms on a fast machine, and a page opens with reads alone, apart from a sign-in's callback and the return from checkout, so `loadValidator` (`network/load-validator.ts`) fetches `network/validator.ts` and its `vendor-validation` chunk when something is saved. When it can't be had (a tab older than the last deploy asks for a file that is gone, or the download stalls for 3 s, which a tab waits out once), the save goes out unchecked and the server's own check stands; a load that failed is reported, however late. The filter controls check a value as it is typed, so the pages with them (Insights, a dashboard, Events, Profiles, a profile's Events) import it and load it with the page, and the dashboard list loads it with the dashboard page's code. Nothing on the Overview or in the shell may: `rules-engine.test.tsx` opens both of the Overview's views, imports App and the sidebar, and fails if the engine loads.

**A rule can only name an enum from a file in `validationRegistry`** (`network/validator.ts`). CEL copies the registry when the validator is made, so a missing file fails as `unresolved attribute`, and only on the inputs that reach it: a `$` key passed while every custom property's value lookup, checked here at the time, failed, because CEL's `||` drops the error. That is a rule the build can't evaluate, so the transport reports it. `transport.test.ts` walks every generated rule; when it fails after `bun run generate`, add the file it names to the registry.

## Error reporting

`reportError` (`analytics/sentry.ts`) sends an error to Sentry unless the browser is offline or it is a ConnectError outside `FAULTS` (Unknown, Internal, Unavailable, DeadlineExceeded, DataLoss). Any other code is an answer the server meant to give, or a cancelled call. Unavailable also carries a few deliberate answers (the demo switched off, a sign-in provider down), reported because a proxy's 503 looks the same.

- **The transport reports requests itself**, tagged `rpc` (`Service/Method`): `reportFaults` a request that failed, and `protovalidate` a save it refused, since forms check their input first and a refusal there is a form that let bad input through. A read the server refuses is an answer like any other, so it is not reported.
- **A screen's report of the same failure sends nothing.** The caller holds the very object Sentry captured, and Sentry skips an object it has seen, so any catch can call `reportError` (`toastRPCError` does). Wrapping a ConnectError in a new one before reporting it counts it twice.
- **One failure reaches Sentry only through a screen's report, untagged:** a stream's error after its response (the Profiles list).
- **An aborted call's error is read off its signal**, as Connect does for the caller: a deadline that fires while the body is read rejects in Chromium with a plain AbortError, which alone reads as `Canceled`.
- **A request that got no answer is one issue, whichever call made it.** Fetch rejects with a bare `TypeError` when nothing gets through, and never says why: the visitor's connection, an extension, or an error page from Cloudflare or a load balancer in front of the API, which carries no CORS headers, so the page can't read it. Sentry groups on the stack, which runs out to the caller, so each call site opened its own issue for the one condition (the first, on 2026-12-04, was the Overview's schema). `reportFaults` gives them one fingerprint and keeps the `rpc` tag: a trickle on that issue is visitors' networks, a spike is an outage. It reads the raw error, not a ConnectError's cause, because Connect wraps every rejection, a bug's `TypeError` included, so past the transport the two look alike.
- **A refusal the user can act on is not reported.** Share throws `ExportRefused` (`lib/capture-chart.ts`) for a chart too large to export, and shows it without reporting it.
