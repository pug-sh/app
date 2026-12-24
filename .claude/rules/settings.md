---
paths:
  - "src/pages/routegen/settings/**"
---

# Settings

## Settings

Seven tabs, from the project outward: Project, Tracking health, Organization, Usage & billing, Account, Appearance, Notifications. Every role gets the same ones. Each is one thing being set, except Tracking health, which reports what's wrong with the project's events: in Project, where Settings opens, it would run its checks on every visit. What would be a nearly empty tab is a section of the one it belongs to (API keys in Project, domains and SSO in Organization, AI connections in Account), and only a section can depend on the role or the server. Notifications is the exception to both: one switch, because it is each person's own choice about one project, and there only where the server sends alert emails, because elsewhere it would offer what can't happen.

- **An option that needs a step first stays on screen, disabled, with the step beside it.** SSO connections, auto-join and who may create organizations need a verified domain, and seeing them is how an admin learns what a domain is for. Hiding them until then was tried and undone.
- **A setting is a `SettingRow`** (`settings/setting-row.tsx`): its name, what it does, and its value or control. It saves on its own, so a tab has no Save button: a pick or a switch at once, a name with the button that appears once it differs.
- **A tab's old address sends the visitor on.** `general`, `api-keys`, `sso`, `usage` and `ai-connections` are pages holding only `MovedTo`, since docs, emails and bookmarks name them. The router couldn't do it with a rule: an address with no project in it survives only where a page claims it (`PROJECT_LESS_PATHS`). `/settings/billing` can't move at all, since the backend returns a checkout there.

## Tracking health

Settings > Tracking health draws `GetTrackingHealth`: four checks of what a project sends. `findings.ts` turns the answer into sentences, and the page draws them.

- **It asks when the tab opens, and nothing else in the app does.** The server keeps no answer and runs four queries for each, so a dot on the tab or a line on the Overview would run them on every page load.
- **A check that didn't run never reads as fine.** A state this build doesn't know, or details that don't fit, read as couldn't check, and a top line of `Nothing to fix` becomes `Nothing to fix in what Pug could check`.
- **The words claim no more than the server checked.** A property or a clicked text counts only when all of it is an address, and the site's own addresses are those at its own domain.
- **Advice names no setting that can make things worse.** A list passed to the SDK's `redactUrlParams` replaces the built-in one, and from 0.1.0 on the SDK stores no visitor ID unless a site asks for it, so the tab links to the docs for both.
