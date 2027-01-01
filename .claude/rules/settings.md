---
paths:
  - "src/pages/routegen/settings/**"
---

# Settings

Seven tabs, from the project outward: Project, Tracking health, Organization, Usage & billing, Account, Appearance, Notifications. Every role gets the same ones. Billing and Appearance have rules of their own (`billing.md`, `appearance.md`).

- **A tab is one thing being set.** What would be a nearly empty tab is a section of the one it belongs to, and only a section can depend on the role or the server. Notifications is the exception to both: a switch for each kind of alert email, shown only where the server sends that kind.
- **An option that needs a step first stays on screen, disabled, with the step beside it.** Hiding SSO and auto-join until a domain was verified was tried and undone: seeing them is how an admin learns what a domain is for.
- **A setting is a `SettingRow` and saves on its own**, so a tab has no Save button. A pick or a switch saves at once, a name with the button that appears once it differs.
- **A tab's old address sends the visitor on** (`MovedTo`), since docs, emails and bookmarks name them. An address with no project in it survives only where a page claims it (`PROJECT_LESS_PATHS`). `/settings/billing` can't move at all: the backend returns a checkout there.

## Tracking health

It draws `GetTrackingHealth`, seven checks of what a project sends. `findings.ts` turns the answer into sentences.

- **It asks when the tab opens, and nothing else in the app does.** The server keeps no answer and queries the project's events again for each, so a dot on the tab would query them on every page load.
- **A check that didn't run never reads as fine.** A state this build doesn't know, or details that don't fit, read as couldn't check. One with too little to go on reads as can't tell yet.
- The words claim no more than the server checked. A property counts only when all of it is an address.
- Advice names no setting that can make things worse. A list passed to the SDK's `redactUrlParams` replaces the built-in one, so the tab links to the docs instead. An `autoCapture` object turns off whatever it leaves out.

## Your own domain

What a site's events can come through on the customer's own domain (`OwnDomain`, on the Project tab): a name that leads to Pug, or a proxy at a path of the site. A server that doesn't run names (`namesEnabled`) shows the proxy alone, without a choice.

- **A proxy's problem shows only after "Check now".** When someone comes back to the page, Pug looks at each address that isn't working, but of a proxy only a change of its state shows. Who is back to copy the route hasn't failed at anything yet. What is wrong with a name shows by itself.
- **It promises an email only where `regularChecks` is set.** A server without that job never sends one.
- **Removing the last proxy spoils the numbers**, since Pug believes proxies only while the project has one: every visitor then has the proxy's place, those without a cookie who use the same browser become one, and at Amazon or Google they count as bots. So that question says so. A name's reminds of its DNS record.
- **Pasted code stays on customers' sites for years.** So the addresses in its snippets have to keep working: `/v<version>/main.js` through the proxy, which both proxies and pug's server know, and `pug.min.js` on the CDN. The version is the setup page's `PUG_CDN_VERSION`, and one from before `fallbackEndpoint` ignores the second address.
- A proxy that nobody entered is mentioned without its address. Anybody can make one up, and the owner might then put a stranger's on their site.
- **While a name waits, the page looks again every 15 seconds, one look at a time, in a visible tab only.** Cloudflare counts Pug's calls for all customers together, so a faster page takes from everybody else.
- **Nobody is told to change a record that is there already.** It may serve something else, or be a wildcard for the whole domain, and Pug can't tell which.
- **Pug's email about a stopped name says the same as the page**, sentence by sentence. A change here needs one there.
