// A page's address without its site: `/pricing?plan=pro`.
export const pathOf = (url: string) => url.replace(/^\w+:\/\/[^/]*/, '')
