import type { ReactNode } from 'react'

/** The title of a shared page with a line under it and, at the right, its age and what a visitor can change. */
export const SharedHeader = ({
  title,
  about,
  isChanged = false,
  children,
}: {
  title: string
  about?: ReactNode
  // Whether a visitor has picked something, which the address doesn't say.
  isChanged?: boolean
  children?: ReactNode
}) => (
  <div className="mb-6 flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
    <div className="min-w-0 flex-1">
      <h1 translate="no" className="text-3xl tracking-tight wrap-break-word">
        {title}
      </h1>
      {about}
    </div>
    <div data-lost-on-reload={isChanged || undefined} className="flex flex-wrap items-center justify-end gap-2">
      {children}
    </div>
  </div>
)
