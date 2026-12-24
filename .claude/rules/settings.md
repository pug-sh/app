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

It draws `GetTrackingHealth`, four checks of what a project sends. `findings.ts` turns the answer into sentences.

- **It asks when the tab opens, and nothing else in the app does.** The server keeps no answer and runs four queries for each, so a dot on the tab would run them on every page load.
- **A check that didn't run never reads as fine.** A state this build doesn't know, or details that don't fit, read as couldn't check.
- The words claim no more than the server checked. A property counts only when all of it is an address.
- Advice names no setting that can make things worse. A list passed to the SDK's `redactUrlParams` replaces the built-in one, so the tab links to the docs instead.
