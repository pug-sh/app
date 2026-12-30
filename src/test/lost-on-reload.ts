// Whether something on the page keeps the tab from reloading by itself for a newer version (`lib/fresh-tab.ts`).
export const holdsReloadBack = () => !!document.querySelector('[data-lost-on-reload]')
