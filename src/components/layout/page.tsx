import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

const Page = ({
  title,
  description,
  actions,
  actionsWrap = false,
  header,
  className,
  children,
}: {
  title: string
  description?: string
  actions?: ReactNode
  /** Puts the actions below the title where there is no room for both. */
  actionsWrap?: boolean
  header?: ReactNode
  className?: string
  children: ReactNode
}) => {
  return (
    <div className={cn('flex-1 py-8 px-page-gutter print:box-decoration-clone', className)}>
      {header ? (
        <div className="mb-8">{header}</div>
      ) : (
        <div className={cn('mb-8 flex items-start justify-between', actionsWrap && 'flex-wrap gap-x-4 gap-y-3')}>
          {/* Whole on a wide screen, or the actions landing would wrap the description. On others it has a least width,
              since Chinese can wrap after every character. */}
          <div
            className={cn(
              'xl:max-w-full xl:shrink-0',
              actionsWrap && 'max-xl:min-w-40 max-xl:grow max-xl:basis-[min-content]',
            )}
          >
            <h1 className="text-2xl tracking-tight">{title}</h1>
            {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
          </div>
          {/* On a phone they wrap, at the right of the title, or from the left below it. */}
          {actions && (
            <div className={cn('flex items-center gap-2 max-sm:flex-wrap', !actionsWrap && 'max-sm:justify-end')}>
              {actions}
            </div>
          )}
        </div>
      )}
      {children}
    </div>
  )
}

export default Page
