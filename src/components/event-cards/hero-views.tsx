import { plural, selectOrdinal, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import {
  AlertCircle,
  AppWindow,
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowDownWideNarrow,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  ArrowUpNarrowWide,
  Ban,
  Bell,
  BellOff,
  Building2,
  Check,
  CheckCheck,
  ClipboardList,
  Compass,
  CreditCard,
  Download,
  FileText,
  Hand,
  Headset,
  Heart,
  KeyRound,
  LifeBuoy,
  ListFilter,
  LockKeyhole,
  LogIn,
  LogOut,
  type LucideIcon,
  Megaphone,
  MessageCircle,
  Minus,
  MonitorOff,
  MonitorUp,
  MousePointer2,
  Pencil,
  Phone,
  PhoneOff,
  Pin,
  PinOff,
  Play,
  Plug,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  Share2,
  Shield,
  ShoppingCart,
  Sparkle,
  Trash2,
  TriangleAlert,
  Undo2,
  UserPlus,
  Video,
  Wrench,
  X,
} from 'lucide-react'
import { Fragment, type ReactNode } from 'react'
import { breakable } from '@/components/breakable'
import { Badge } from '@/components/ui/badge'
import { formatPercent } from '@/lib/intl'
import { cn } from '@/lib/utils'
import { conversationTitle, messageTitle, whereLine } from './chat-words'
import type { EventFamily } from './families'
import type { AccountAction, AppState, CardHero, DeviceKind, McpOutcome, Tone } from './heroes'

// How each hero is drawn. The drawings are line work in the muted ink, with the event's own colour (`accent`, its
// badge's) for the one thing that matters: what was bought, where the click landed, which result was picked. Type
// stays at the card's scale: titles at 14px, figures at 16px, notes at 12px.

type HeroOf<T extends CardHero['type']> = Extract<CardHero, { type: T }>
type Drawn<T extends CardHero['type']> = { hero: HeroOf<T>; accent: string }

// U+2212, the minus sign figures take: a hyphen sits too high and too short beside digits.
const MINUS = '−'

// A colour mixed into the popover, so it stays opaque: two tinted shapes that meet don't darken where they overlap.
const tint = (color: string, percent: number) => `color-mix(in oklab, ${color} ${percent}%, var(--popover))`

const TONE_TEXT = { neutral: 'text-muted-foreground', caution: 'text-caution', negative: 'text-negative' }
const TONE_COLOR = { neutral: 'var(--muted-foreground)', caution: 'var(--caution)', negative: 'var(--negative)' }

// ── Type ────────────────────────────────────────────────────────────────────

// `sent` is for words the event sent and nothing else, which a page translator leaves alone.
type Words = { children: ReactNode; className?: string; sent?: boolean }

const Title = ({ children, className, sent }: Words) => (
  <span
    translate={sent ? 'no' : undefined}
    className={cn('line-clamp-2 text-sm text-foreground [overflow-wrap:anywhere]', className)}
  >
    {children}
  </span>
)

const Note = ({ children, className, sent }: Words) => (
  <span translate={sent ? 'no' : undefined} className={cn('truncate text-xs text-muted-foreground', className)}>
    {children}
  </span>
)

const Code = ({ children, className }: { children: ReactNode; className?: string }) => (
  <span translate="no" className={cn('truncate font-mono text-xs text-muted-foreground', className)}>
    {children}
  </span>
)

// What the event sent, inside a sentence of ours.
const Sent = ({ children }: { children: ReactNode }) => <span translate="no">{children}</span>

// What happened, and why when the event says.
const WithReason = ({ what, reason }: { what: string; reason?: string }) => {
  if (!reason) return what
  const why = <Sent>{reason}</Sent>
  return (
    <Trans>
      {what}: {why}
    </Trans>
  )
}

const RoleNote = ({ role }: { role: string }) => {
  const sent = <Sent>{role}</Sent>
  return (
    <Note>
      <Trans>As {sent}</Trans>
    </Note>
  )
}

// Several facts on one line. The ones the event sent come wrapped in <Sent>.
const Facts = ({ facts }: { facts: ReactNode[] }) =>
  facts.filter(Boolean).map((fact, i) => (
    <Fragment key={i}>
      {i > 0 && ' · '}
      {fact}
    </Fragment>
  ))

// A note that may take a second line: beside a drawing the words get about 13rem.
const LongNote = ({ children, className }: { children: ReactNode; className?: string }) => (
  <span className={cn('line-clamp-2 text-xs text-muted-foreground [overflow-wrap:anywhere]', className)}>
    {children}
  </span>
)

const Figure = ({ children, className }: { children: ReactNode; className?: string }) => (
  <span className={cn('text-base leading-snug text-foreground tabular-nums', className)}>{children}</span>
)

// A value that changed, the old one muted.
const Change = ({ from, to, className }: { from: string; to: ReactNode; className?: string }) => (
  <span className={cn('flex items-center gap-1.5 text-sm', className)}>
    <span translate="no" className="truncate text-muted-foreground">
      {from}
    </span>
    <ArrowRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
    <span className="truncate text-foreground">{to}</span>
  </span>
)

// A drawing beside the words about it.
const Beside = ({ glyph, children }: { glyph: ReactNode; children: ReactNode }) => (
  <div className="flex items-center gap-3">
    {glyph}
    <div className="flex min-w-0 flex-col gap-0.5">{children}</div>
  </div>
)

// An icon on a tinted tile: square for a thing, round for a control or a person.
const IconTile = ({
  icon: Icon,
  color,
  round,
  strength = 16,
}: {
  icon: LucideIcon
  color: string
  round?: boolean
  strength?: number
}) => (
  <span
    className={cn('flex size-9 shrink-0 items-center justify-center', round ? 'rounded-full' : 'rounded-[10px]')}
    style={{ background: tint(color, strength) }}
  >
    <Icon aria-hidden className="size-4" style={{ color }} />
  </span>
)

// A badge on a drawing's corner, saying what happened to it. The drawing's wrapper is `relative`.
const Mark = ({ icon: Icon, color }: { icon: LucideIcon; color: string }) => (
  <span className="absolute -top-1.5 -right-1.5 flex size-[18px] items-center justify-center rounded-full bg-popover shadow-[0_0_0_1px_var(--border)]">
    <Icon aria-hidden className="size-3" style={{ color }} />
  </span>
)

// A drawing with its badge on the corner.
const Marked = ({ glyph, mark, color }: { glyph: ReactNode; mark: LucideIcon; color: string }) => (
  <span className="relative flex shrink-0">
    {glyph}
    <Mark icon={mark} color={color} />
  </span>
)

// The shared look of the miniature drawings: a muted outline, at the strength of the card's own hairlines.
const svgProps = (width: number, height: number) => ({
  width,
  height,
  viewBox: `0 0 ${width} ${height}`,
  'aria-hidden': true,
  className: 'shrink-0 overflow-visible text-muted-foreground',
})
const OUTLINE = { fill: 'none', stroke: 'currentColor', strokeOpacity: 0.35 }
const SKELETON = { fill: 'currentColor', fillOpacity: 0.18 }

// A sheet with its corner folded, for anything that is a document: an article, a file, an export.
const Page = ({ children }: { children?: ReactNode }) => (
  <svg {...svgProps(30, 38)}>
    <path d="M.5 3.5a3 3 0 0 1 3-3h15l11 11v23a3 3 0 0 1-3 3h-23a3 3 0 0 1-3-3Z" {...OUTLINE} />
    <path d="M18.5.5v8a3 3 0 0 0 3 3h8" {...OUTLINE} />
    {children}
  </svg>
)

// ── Pages and screens ───────────────────────────────────────────────────────

// An address breaks after each slash and separator, and a name written in code (`spotlight_hero_source_settings`, an
// Android package) after its underscores and dots.
const ADDRESS_BREAKS = /(?<=[/?&])/
const CODE_BREAKS = /(?<=[_.])/

// A page's address as a browser's bar shows it: its host in body ink between the quieter scheme and path.
const AddressBar = ({ hero }: { hero: HeroOf<'page'> }) => {
  if (!hero.host && !hero.path) return null
  return (
    <div translate="no" className="rounded-md bg-muted/70 px-2 py-1 text-xs">
      <span className="line-clamp-2 [overflow-wrap:anywhere]">
        {hero.scheme && <span className="text-muted-foreground">{hero.scheme}</span>}
        {hero.host && <span className="text-foreground">{hero.host}</span>}
        {hero.path && <span className="text-muted-foreground">{breakable(hero.path, ADDRESS_BREAKS)}</span>}
      </span>
    </div>
  )
}

// The page an event happened on, as a browser shows it: the title, then the address bar.
const PageWords = ({ hero }: { hero: HeroOf<'page'> }) => (
  <div className="flex flex-col gap-2">
    {hero.title && <Title sent>{hero.title}</Title>}
    <AddressBar hero={hero} />
  </div>
)

// The part of a device's outline the app draws in.
type Area = { x: number; y: number; w: number; h: number }

// Each device the app SDKs name, at the size of the other drawings, and where its screen is.
const DEVICES: Record<DeviceKind, { width: number; height: number; screen: Area; body: ReactNode }> = {
  phone: {
    width: 26,
    height: 44,
    screen: { x: 3.5, y: 6.5, w: 19, h: 31 },
    body: (
      <>
        <rect x={0.5} y={0.5} width={25} height={43} rx={5} {...OUTLINE} />
        <rect x={10} y={3} width={6} height={1.5} rx={0.75} {...SKELETON} />
        <rect x={9} y={39.5} width={8} height={1.5} rx={0.75} {...SKELETON} />
      </>
    ),
  },
  tv: {
    width: 54,
    height: 38,
    screen: { x: 3, y: 3, w: 48, h: 26 },
    body: (
      <>
        <rect x={0.5} y={0.5} width={53} height={31} rx={2} {...OUTLINE} />
        <path d="M13 32l-3 5.5M41 32l3 5.5" {...OUTLINE} strokeLinecap="round" />
      </>
    ),
  },
  desktop: {
    width: 56,
    height: 36,
    screen: { x: 9, y: 3, w: 38, h: 24.5 },
    body: (
      <>
        <rect x={6.5} y={0.5} width={43} height={29} rx={2.5} {...OUTLINE} />
        <path d="M.5 30.5h55v1.5a2 2 0 0 1-2 2h-51a2 2 0 0 1-2-2Z" {...OUTLINE} />
        <rect x={24} y={30.5} width={8} height={1.2} rx={0.6} {...SKELETON} />
      </>
    ),
  },
  screen: {
    width: 44,
    height: 32,
    screen: { x: 3, y: 3, w: 38, h: 26 },
    body: <rect x={0.5} y={0.5} width={43} height={31} rx={3.5} {...OUTLINE} />,
  },
}

// What was on a device's screen, drawn into its area.
type Content = (a: Area, accent: string) => ReactNode

// What a screen shows below its bar.
const contentLines = (a: Area) =>
  [0.74, 0.9, 0.58].map((width, i) => (
    <rect
      key={width}
      x={a.x}
      y={a.y + a.h * (0.36 + i * 0.2)}
      width={a.w * width}
      height={Math.max(1.6, a.h * 0.07)}
      rx={0.8}
      {...SKELETON}
    />
  ))

// A screen of the app: its bar in the event's colour, then lines of content.
const appScreen: Content = (a, accent) => (
  <>
    <rect x={a.x} y={a.y} width={a.w} height={a.h * 0.22} rx={1.5} style={{ fill: accent }} fillOpacity={0.3} />
    {contentLines(a)}
  </>
)

// A page in a browser: the window's three buttons, its address bar in the event's colour, then lines of the page.
const webPage: Content = (a, accent) => {
  const bar = a.h * 0.22
  const field = bar * 0.64
  return (
    <>
      {[0, 1, 2].map(i => (
        <circle
          key={i}
          cx={a.x + bar * (0.32 + i * 0.48)}
          cy={a.y + bar / 2}
          r={bar * 0.17}
          fill="currentColor"
          fillOpacity={0.35}
        />
      ))}
      <rect
        x={a.x + bar * 1.75}
        y={a.y + (bar - field) / 2}
        width={a.w - bar * 1.95}
        height={field}
        rx={field / 2}
        style={{ fill: accent }}
        fillOpacity={0.3}
      />
      {contentLines(a)}
    </>
  )
}

// A device the app ran on, with what was on its screen, and a mark on its corner for where the app went.
const DeviceDrawing = ({
  device,
  accent,
  content,
  mark,
}: {
  device: DeviceKind
  accent: string
  content: Content
  mark?: LucideIcon
}) => {
  const { width, height, screen, body } = DEVICES[device]
  return (
    <span className="relative flex shrink-0">
      <svg {...svgProps(width, height)}>
        {body}
        {content(screen, accent)}
      </svg>
      {mark && <Mark icon={mark} color={accent} />}
    </span>
  )
}

// A page view's own page: the browser it was seen in beside the page's name, then its address under both, since beside
// the drawing an ordinary host no longer fits a line. An untitled page goes by its host, as a browser tab names one.
// The page the other card leads with is its words alone.
const PageHero = ({ hero, accent }: Drawn<'page'>) => {
  if (!hero.device) return <PageWords hero={hero} />
  const browser = <DeviceDrawing device={hero.device} accent={accent} content={webPage} />
  const name = hero.title ?? (hero.host && breakable(hero.host, CODE_BREAKS))
  if (!name) {
    return (
      <Beside glyph={browser}>
        <AddressBar hero={hero} />
      </Beside>
    )
  }
  return (
    <div className="flex flex-col gap-2">
      <Beside glyph={browser}>
        <Title sent>{name}</Title>
      </Beside>
      <AddressBar hero={hero} />
    </div>
  )
}

const ScreenHero = ({ hero, accent }: Drawn<'screen'>) => (
  <Beside glyph={<DeviceDrawing device={hero.device} accent={accent} content={appScreen} />}>
    <Title sent>{breakable(hero.name, CODE_BREAKS)}</Title>
    {hero.detail && <Code>{hero.detail}</Code>}
  </Beside>
)

// ── Shopping ────────────────────────────────────────────────────────────────

// A price on a tag: the point and its hole drawn, the body sized to the price.
const PriceTag = ({ price, accent }: { price: string; accent: string }) => (
  <span className="flex h-[22px] items-stretch self-start">
    <svg width={8} height={22} viewBox="0 0 8 22" aria-hidden className="-mr-px shrink-0">
      <path
        d="M8 0H6.6a1.6 1.6 0 0 0-1.3.7L.4 10a1.8 1.8 0 0 0 0 2l4.9 9.3a1.6 1.6 0 0 0 1.3.7H8Z"
        style={{ fill: tint(accent, 18) }}
      />
    </svg>
    <span
      className="flex items-center gap-1.5 rounded-r-[5px] pr-2 pl-0.5 text-sm text-foreground tabular-nums"
      style={{ background: tint(accent, 18) }}
    >
      <span className="size-[5px] shrink-0 rounded-full bg-popover" />
      {price}
    </span>
  </span>
)

const ProductHero = ({ hero, accent }: Drawn<'product'>) => (
  <div className="flex flex-col gap-2">
    {hero.saved && (
      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Heart
          aria-hidden
          className="size-3.5 shrink-0"
          style={hero.saved === 'added' ? { color: accent, fill: accent } : undefined}
        />
        {hero.saved === 'added' ? t`Saved to the wishlist` : t`Taken off the wishlist`}
      </span>
    )}
    {(hero.name || hero.id || hero.detail) && (
      <div className="flex flex-col gap-0.5">
        {hero.name && <Title sent>{hero.name}</Title>}
        {hero.id && (
          <span translate="no" className="truncate font-mono text-sm text-foreground">
            {hero.id}
          </span>
        )}
        {hero.detail && <Note sent>{hero.detail}</Note>}
      </div>
    )}
    {hero.price && <PriceTag price={hero.price} accent={accent} />}
  </div>
)

// A cart with what went in or came out of it on its badge.
const CartLineHero = ({ hero, accent }: Drawn<'cart-line'>) => (
  <Beside
    glyph={
      <span
        className="relative flex size-10 shrink-0 items-center justify-center rounded-lg"
        style={{ background: tint(accent, 14) }}
      >
        <ShoppingCart aria-hidden className="size-5" style={{ color: accent }} />
        <span className="absolute -top-2 -right-2.5 rounded-full bg-popover px-1.5 text-xs text-foreground tabular-nums shadow-[0_0_0_1px_var(--border)]">
          {hero.change === 'add' ? '+' : MINUS}
          {hero.quantity ?? 1}
        </span>
      </span>
    }
  >
    <Figure>{hero.total}</Figure>
    {hero.each && (
      <Note className="tabular-nums">
        {hero.quantity} × {hero.each}
      </Note>
    )}
    {hero.name && (
      <Title sent className="line-clamp-1">
        {hero.name}
      </Title>
    )}
    {hero.detail && <Note sent>{hero.detail}</Note>}
  </Beside>
)

// Where a cart's boxes sit: three in its basket, then two piled on top.
const CART_BOXES = [
  [13, 15],
  [20, 15],
  [27, 15],
  [16.5, 8],
  [23.5, 8],
] as const

// A cart holding a box for each item, up to five; a fuller cart is drawn full.
const Cart = ({ items, accent }: { items?: number; accent: string }) => (
  <svg {...svgProps(40, 34)}>
    {CART_BOXES.slice(0, Math.min(items ?? 0, CART_BOXES.length)).map(([x, y]) => (
      <rect key={`${x}-${y}`} x={x} y={y} width={6} height={6} rx={1.25} style={{ fill: accent }} fillOpacity={0.55} />
    ))}
    <g {...OUTLINE} strokeOpacity={0.5} strokeWidth={1.25} strokeLinecap="round" strokeLinejoin="round">
      <path d="M1.5 4.5h3.5l2 8" />
      <path d="M7 12.5h31.5l-3 10.5a2 2 0 0 1-1.9 1.5H12.1a2 2 0 0 1-1.9-1.5L7 12.5" />
      <circle cx={14} cy={29.5} r={2.25} />
      <circle cx={31} cy={29.5} r={2.25} />
    </g>
  </svg>
)

const cartLine = ({ stage, items }: HeroOf<'cart'>) => {
  if (stage === 'cart') {
    if (items === undefined) return t`In the cart`
    return plural(items, { one: '# item in the cart', other: '# items in the cart' })
  }
  if (items === undefined) return t`At checkout`
  return plural(items, { one: '# item at checkout', other: '# items at checkout' })
}

const CartHero = ({ hero, accent }: Drawn<'cart'>) => (
  <Beside glyph={<Cart items={hero.items} accent={accent} />}>
    {hero.total && <Figure>{hero.total}</Figure>}
    <Note>{cartLine(hero)}</Note>
  </Beside>
)

// The steps done so far, this one ticked, and a dashed line on to whatever comes next. The schema doesn't say how
// many steps a checkout has, so none are drawn ahead.
const MAX_STEP_DOTS = 6

const StepHero = ({ hero, accent }: Drawn<'step'>) => {
  const step = hero.index === undefined ? undefined : hero.index + 1
  const drawn = Math.min(step ?? 1, MAX_STEP_DOTS)
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center" aria-hidden>
        {Array.from({ length: drawn }, (_, i) => (
          <Fragment key={i}>
            {i > 0 && <span className="h-px w-3.5" style={{ background: accent }} />}
            {i < drawn - 1 ? (
              <span className="size-2 rounded-full" style={{ background: accent }} />
            ) : (
              <span className="flex size-4 items-center justify-center rounded-full" style={{ background: accent }}>
                <Check className="size-2.5 text-popover" strokeWidth={3.5} />
              </span>
            )}
          </Fragment>
        ))}
        <span className="ml-1 w-7 border-t border-dashed border-muted-foreground/40" />
      </div>
      <div className="flex flex-col gap-0.5">
        {hero.step && <Title sent>{hero.step}</Title>}
        {step !== undefined && (
          <Note>
            <Trans>Step {step} done</Trans>
          </Note>
        )}
      </div>
    </div>
  )
}

// A purchase as its receipt: the line bought, a tear, the total, then how it was paid and the order it made.
const ReceiptHero = ({ hero }: Drawn<'receipt'>) => (
  <div className="flex min-w-[min(13rem,100%)] flex-col gap-2 text-xs">
    {(hero.item || hero.detail) && (
      <div className="flex flex-col gap-0.5">
        {hero.item && (
          <div className="flex items-baseline gap-3">
            <Title sent className="min-w-0 flex-1">
              {hero.item}
            </Title>
            {hero.quantity !== undefined && (
              <span className="shrink-0 text-muted-foreground tabular-nums">×{hero.quantity}</span>
            )}
          </div>
        )}
        {hero.detail && <Note sent>{hero.detail}</Note>}
      </div>
    )}
    <div className="flex items-baseline justify-between gap-3 border-t border-dashed border-muted-foreground/40 pt-2">
      <span className="text-muted-foreground">
        <Trans>Total</Trans>
      </span>
      <Figure>{hero.total}</Figure>
    </div>
    {(hero.payment || hero.order) && (
      <div className="flex items-center gap-3 text-muted-foreground">
        {hero.payment && (
          <span className="flex min-w-0 items-center gap-1.5">
            <CreditCard aria-hidden className="size-3.5 shrink-0" />
            <span translate="no" className="truncate">
              {hero.payment}
            </span>
          </span>
        )}
        {hero.order && <Code className="ml-auto">{hero.order}</Code>}
      </div>
    )}
  </div>
)

const RefundHero = ({ hero }: Drawn<'refund'>) => (
  <Beside glyph={<IconTile icon={Undo2} color="var(--negative)" round strength={12} />}>
    <Figure className="text-negative">
      {MINUS}
      {hero.total}
    </Figure>
    {hero.reason && (
      <Note sent className="text-foreground">
        {hero.reason}
      </Note>
    )}
    {hero.order && <Code>{hero.order}</Code>}
  </Beside>
)

// A coupon as its ticket: what it took off on the stub, the code past the perforation.
const CouponHero = ({ hero, accent }: Drawn<'coupon'>) => {
  const { off } = hero
  const edge = hero.removed ? 'var(--muted-foreground)' : accent
  return (
    <div className="flex flex-col gap-1.5">
      <div
        className={cn('flex items-stretch self-start rounded-md border border-dashed', hero.removed && 'opacity-60')}
        style={{ borderColor: edge }}
      >
        {off && (
          <span
            className="flex items-center rounded-l-[5px] px-2.5 py-1.5 text-sm text-foreground tabular-nums"
            style={{ background: tint(accent, 16) }}
          >
            <Trans>{off} off</Trans>
          </span>
        )}
        {hero.code && (
          <span
            translate="no"
            className={cn(
              'flex items-center border-dashed px-2.5 py-1.5 font-mono text-sm text-foreground',
              off && 'border-l',
              hero.removed && 'line-through',
            )}
            style={{ borderColor: edge }}
          >
            {hero.code}
          </span>
        )}
      </div>
      {hero.removed && (
        <Note>
          <WithReason what={t`Removed`} reason={hero.reason} />
        </Note>
      )}
    </div>
  )
}

// A shelf of six tiles, as many filled as the list holds.
const Shelf = ({ items, accent }: { items?: number; accent: string }) => {
  const filled = Math.min(items ?? 6, 6)
  return (
    <svg {...svgProps(38, 25)}>
      {Array.from({ length: 6 }, (_, i) => {
        const [x, y] = [(i % 3) * 13 + 0.5, Math.floor(i / 3) * 13 + 0.5]
        return i < filled ? (
          <rect key={i} x={x} y={y} width={11} height={11} rx={2.5} style={{ fill: accent }} fillOpacity={0.45} />
        ) : (
          <rect key={i} x={x} y={y} width={11} height={11} rx={2.5} {...OUTLINE} strokeDasharray="2 2" />
        )
      })}
    </svg>
  )
}

const ListHero = ({ hero, accent }: Drawn<'list'>) => (
  <Beside glyph={<Shelf items={hero.items} accent={accent} />}>
    {hero.name && <Title sent>{hero.name}</Title>}
    {(hero.items !== undefined || hero.detail) && (
      <Note>
        <Facts
          facts={[
            hero.items !== undefined && plural(hero.items, { one: '# product', other: '# products' }),
            hero.detail && <Sent>{hero.detail}</Sent>,
          ]}
        />
      </Note>
    )}
  </Beside>
)

// ── Finding things ──────────────────────────────────────────────────────────

const SearchBox = ({ query }: { query: string }) => (
  <div className="flex min-w-[min(13rem,100%)] items-center gap-2 rounded-lg border border-border bg-background px-2.5 py-1.5">
    <Search aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
    <Title sent className="min-w-0">
      {query}
    </Title>
  </div>
)

const SearchHero = ({ hero }: Drawn<'search'>) => <SearchBox query={hero.query} />

// Lengths of the results not picked, as percentages of the row.
const RESULT_LENGTHS = [72, 54, 64, 46, 60]

// The results around the one picked: two above it, one below, numbered from one as a reader counts them.
const ResultHero = ({ hero, accent }: Drawn<'result'>) => {
  const first = Math.max(0, hero.index - 2)
  const rows = Array.from({ length: hero.index - first + 2 }, (_, i) => first + i)
  return (
    <div className="flex flex-col gap-2">
      {hero.query && <SearchBox query={hero.query} />}
      <div className="flex flex-col gap-1 text-xs">
        {rows.map(n =>
          n === hero.index ? (
            <div
              key={n}
              className="-mx-1.5 flex items-center gap-2 rounded-md px-1.5 py-0.5"
              style={{ background: tint(accent, 14) }}
            >
              <span className="w-4 shrink-0 text-right text-foreground tabular-nums">{n + 1}</span>
              <span className="truncate font-mono text-foreground">
                {hero.item ? <Sent>{hero.item}</Sent> : t`Picked`}
              </span>
              <MousePointer2
                aria-hidden
                className="ml-auto size-3.5 shrink-0"
                style={{ color: accent, fill: accent }}
              />
            </div>
          ) : (
            <div key={n} className="flex items-center gap-2 py-0.5">
              <span className="w-4 shrink-0 text-right text-faint tabular-nums">{n + 1}</span>
              <span
                className="h-1.5 rounded-full bg-muted-foreground/15"
                style={{ width: `${RESULT_LENGTHS[n % RESULT_LENGTHS.length]}%` }}
              />
            </div>
          ),
        )}
      </div>
    </div>
  )
}

// A row of recommendations, the one this event is about marked: outlined when shown, filled when clicked.
const RecommendationHero = ({ hero, accent }: Drawn<'recommendation'>) => {
  const first = hero.index === undefined ? 0 : Math.max(0, hero.index - 2)
  const place = hero.index === undefined ? undefined : hero.index + 1
  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-1.5" aria-hidden>
        {Array.from({ length: 5 }, (_, i) => first + i).map(n =>
          n === hero.index ? (
            <span
              key={n}
              className="relative h-9 w-7 rounded-md"
              style={
                hero.clicked
                  ? { background: tint(accent, 40) }
                  : { background: tint(accent, 10), boxShadow: `inset 0 0 0 1.5px ${accent}` }
              }
            >
              {hero.clicked && (
                <MousePointer2
                  className="absolute -right-1.5 -bottom-1.5 size-3.5"
                  style={{ color: accent, fill: accent }}
                />
              )}
            </span>
          ) : (
            <span key={n} className="h-9 w-7 rounded-md bg-muted-foreground/10" />
          ),
        )}
      </div>
      <div className="flex flex-col gap-0.5">
        {hero.item && (
          <span translate="no" className="truncate font-mono text-sm text-foreground">
            {hero.item}
          </span>
        )}
        {(place !== undefined || hero.source) && (
          <Note>
            <Facts
              facts={[
                place !== undefined &&
                  selectOrdinal(place, {
                    one: '#st recommendation',
                    two: '#nd recommendation',
                    few: '#rd recommendation',
                    other: '#th recommendation',
                  }),
                hero.source && <Sent>{hero.source}</Sent>,
              ]}
            />
          </Note>
        )}
      </div>
    </div>
  )
}

// A filter or a sort, as the chip a shop's own list would show for it.
const ControlChip = ({ icon, children, accent }: { icon: typeof ListFilter; children: ReactNode; accent: string }) => {
  const Icon = icon
  return (
    <span className="flex max-w-full items-center gap-1.5 self-start rounded-md border border-border bg-background px-2 py-1 text-sm">
      <Icon aria-hidden className="size-3.5 shrink-0" style={{ color: accent }} />
      {children}
    </span>
  )
}

const FilterHero = ({ hero, accent }: Drawn<'filter'>) => (
  <ControlChip icon={ListFilter} accent={accent}>
    <span translate="no" className="shrink-0 text-muted-foreground">
      {hero.key}
    </span>
    {hero.value && (
      <>
        <span className="shrink-0 text-muted-foreground">=</span>
        <span translate="no" className="truncate text-foreground">
          {hero.value}
        </span>
      </>
    )}
  </ControlChip>
)

const SORT_ICONS = { asc: ArrowUpNarrowWide, desc: ArrowDownWideNarrow }

const SortHero = ({ hero, accent }: Drawn<'sort'>) => (
  <div className="flex flex-col gap-1.5">
    <ControlChip icon={hero.direction ? SORT_ICONS[hero.direction] : ArrowUpDown} accent={accent}>
      <span className="shrink-0 text-muted-foreground">
        <Trans>Sort by</Trans>
      </span>
      <span translate="no" className="truncate text-foreground">
        {hero.key}
      </span>
    </ControlChip>
    {hero.direction && <Note>{hero.direction === 'asc' ? t`Ascending` : t`Descending`}</Note>}
  </div>
)

const Doc = ({ accent }: { accent: string }) => (
  <Page>
    <rect x={5} y={15} width={14} height={2.5} rx={1.25} style={{ fill: accent }} fillOpacity={0.6} />
    {[20, 16, 19].map((width, i) => (
      <rect key={width} x={5} y={21 + i * 4.5} width={width} height={2} rx={1} {...SKELETON} />
    ))}
  </Page>
)

const ArticleHero = ({ hero, accent }: Drawn<'article'>) => (
  <Beside glyph={<Doc accent={accent} />}>
    <Title sent className="line-clamp-3">
      {hero.title}
    </Title>
    {hero.detail && <Note sent>{hero.detail}</Note>}
  </Beside>
)

// ── Media ───────────────────────────────────────────────────────────────────

// A player's frame with its state in the middle. The schemas don't carry a video's length, so no progress is drawn.
const PlayerFrame = ({
  action,
  forward,
  accent,
}: {
  action: HeroOf<'media'>['action']
  forward?: boolean
  accent: string
}) => (
  <svg {...svgProps(56, 34)}>
    <rect
      x={0.5}
      y={0.5}
      width={55}
      height={33}
      rx={4}
      fill="currentColor"
      fillOpacity={0.06}
      stroke="currentColor"
      strokeOpacity={0.35}
    />
    <g style={{ fill: accent, stroke: accent }}>
      {(action === 'start' || action === 'play') && <path d="M24.5 11v12l9.5-6Z" strokeWidth={0} />}
      {action === 'pause' && (
        <>
          <rect x={23} y={11} width={3.5} height={12} rx={1} strokeWidth={0} />
          <rect x={29.5} y={11} width={3.5} height={12} rx={1} strokeWidth={0} />
        </>
      )}
      {action === 'seek' && (
        <path
          d={forward ? 'M20 11.5v11l7-5.5Zm8 0v11l7-5.5Z' : 'M36 11.5v11l-7-5.5Zm-8 0v11l-7-5.5Z'}
          strokeWidth={0}
        />
      )}
      {action === 'end' && (
        <path
          d="M22.5 17.5l3.5 3.5 7.5-8"
          fill="none"
          strokeWidth={2.25}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </g>
  </svg>
)

const WAVE = [4, 9, 14, 7, 17, 11, 6, 13, 8, 15, 6, 10, 4]

// A clip of sound, with the player's state at its head.
const Waveform = ({ action, accent }: { action: HeroOf<'media'>['action']; accent: string }) => (
  <svg {...svgProps(56, 34)}>
    {WAVE.map((height, i) => (
      <rect
        key={`${i}-${height}`}
        x={3 + i * 4}
        y={17 - height / 2}
        width={2}
        height={height}
        rx={1}
        style={{ fill: action === 'end' ? accent : 'currentColor' }}
        fillOpacity={action === 'end' ? 0.6 : 0.3}
      />
    ))}
    {action !== 'end' && (
      <circle cx={28} cy={17} r={8} fill="var(--popover)" style={{ stroke: accent }} strokeWidth={1.25} />
    )}
    {(action === 'start' || action === 'play') && <path d="M26 13.5v7l5.5-3.5Z" style={{ fill: accent }} />}
    {action === 'pause' && <path d="M25.5 13.5h2v7h-2Zm3 0h2v7h-2Z" style={{ fill: accent }} />}
    {action === 'seek' && <path d="M24.5 14v6l3.5-3Zm3.5 0v6l3.5-3Z" style={{ fill: accent }} />}
  </svg>
)

const mediaLine = ({ action, medium, at, forward }: HeroOf<'media'>) => {
  switch (action) {
    case 'start':
      return t`Started playing`
    case 'play':
      return at ? t`Playing from ${at}` : t`Playing`
    case 'pause':
      return at ? t`Paused at ${at}` : t`Paused`
    case 'seek':
      if (!at) return t`Moved through it`
      return forward ? t`Skipped ahead to ${at}` : t`Went back to ${at}`
    case 'end':
      return medium === 'video' ? t`Watched to the end` : t`Listened to the end`
  }
}

const MediaHero = ({ hero, accent }: Drawn<'media'>) => {
  const { from } = hero
  return (
    <Beside
      glyph={
        hero.medium === 'video' ? (
          <PlayerFrame action={hero.action} forward={hero.forward} accent={accent} />
        ) : (
          <Waveform action={hero.action} accent={accent} />
        )
      }
    >
      <Title className="tabular-nums">{mediaLine(hero)}</Title>
      {from && <Note className="tabular-nums">{t({ message: `from ${from}`, context: 'where a seek started' })}</Note>}
      {hero.id && <Code>{hero.id}</Code>}
    </Beside>
  )
}

// ── Scroll depth ────────────────────────────────────────────────────────────

const PAGE_W = 38
const PAGE_H = 52
// Text lines in the miniature page, as [top, length] fractions.
const PAGE_LINES = [
  [0.13, 0.78],
  [0.24, 0.52],
  [0.35, 0.7],
  [0.46, 0.44],
  [0.57, 0.74],
  [0.68, 0.5],
  [0.79, 0.66],
] as const

// A page in miniature: what the visitor scrolled past is tinted and its lines drawn solid, what they never reached is
// faint, and a rule marks how far down they got.
const PageDepth = ({ percent, accent }: { percent: number; accent: string }) => {
  const depth = 1 + (percent / 100) * (PAGE_H - 2)
  return (
    <svg {...svgProps(PAGE_W, PAGE_H)}>
      <rect x={0.5} y={0.5} width={PAGE_W - 1} height={PAGE_H - 1} rx={4} {...OUTLINE} />
      <rect x={1} y={1} width={PAGE_W - 2} height={depth - 1} rx={3.5} style={{ fill: accent }} fillOpacity={0.14} />
      {PAGE_LINES.map(([top, length]) => (
        <rect
          key={top}
          x={6}
          y={top * PAGE_H}
          width={(PAGE_W - 12) * length}
          height={2}
          rx={1}
          fill="currentColor"
          fillOpacity={top * PAGE_H < depth ? 0.5 : 0.15}
        />
      ))}
      <line
        x1={-3}
        x2={PAGE_W + 3}
        y1={depth}
        y2={depth}
        style={{ stroke: accent }}
        strokeWidth={1.5}
        strokeLinecap="round"
      />
      <circle cx={PAGE_W + 3} cy={depth} r={2.5} style={{ fill: accent }} />
    </svg>
  )
}

const DepthHero = ({ hero, accent }: Drawn<'depth'>) => {
  const { pixels } = hero
  return (
    <Beside glyph={<PageDepth percent={hero.percent} accent={accent} />}>
      <Figure>{formatPercent(hero.percent)}</Figure>
      <Note>
        <Trans>down the page</Trans>
      </Note>
      {pixels && <Note className="tabular-nums">{t`${pixels} from the top`}</Note>}
    </Beside>
  )
}

// ── Clicks ──────────────────────────────────────────────────────────────────

const SPOT_MAX_W = 68
const SPOT_MAX_H = 52
// A landscape window gets a toolbar, which the click's coordinates sit below; a phone's screen is all page.
const TOOLBAR_H = 6
// Room past the window's right edge for a rage click's rings, so they stop short of the words beside them.
const RING_ROOM = 8

// The window a click landed in, with a mark where it landed: a dot for a click, rings for a rage click (one spot,
// clicked again and again), and a hollow ring for a dead click, which did nothing.
const ClickSpot = ({
  spot,
  variant,
  accent,
}: {
  spot: NonNullable<HeroOf<'click'>['spot']>
  variant: HeroOf<'click'>['variant']
  accent: string
}) => {
  const landscape = spot.aspect >= SPOT_MAX_W / SPOT_MAX_H
  const width = landscape ? SPOT_MAX_W : Math.max(20, SPOT_MAX_H * spot.aspect)
  const height = landscape ? SPOT_MAX_W / spot.aspect : SPOT_MAX_H
  const toolbar = spot.aspect > 1 ? TOOLBAR_H : 0
  const cx = 2 + spot.left * (width - 4)
  const cy = toolbar + 2 + spot.top * (height - toolbar - 4)

  return (
    <svg {...svgProps(width + (variant === 'rage' ? RING_ROOM : 0), height)}>
      <rect x={0.5} y={0.5} width={width - 1} height={height - 1} rx={3} {...OUTLINE} />
      {toolbar > 0 && (
        <line x1={0.5} x2={width - 0.5} y1={toolbar} y2={toolbar} stroke="currentColor" strokeOpacity={0.2} />
      )}
      {variant === 'rage' && (
        <>
          <circle cx={cx} cy={cy} r={10} fill="none" style={{ stroke: accent }} strokeOpacity={0.25} />
          <circle cx={cx} cy={cy} r={6.5} fill="none" style={{ stroke: accent }} strokeOpacity={0.5} />
        </>
      )}
      {variant === 'click' && <circle cx={cx} cy={cy} r={6} style={{ fill: accent }} fillOpacity={0.2} />}
      {variant === 'dead' ? (
        <circle cx={cx} cy={cy} r={3} fill="none" style={{ stroke: accent }} strokeWidth={1.5} />
      ) : (
        <circle cx={cx} cy={cy} r={2.75} style={{ fill: accent }} />
      )}
    </svg>
  )
}

// Where a click landed, and the thing it landed on, drawn as the control it was.
const ClickHero = ({ hero, accent }: Drawn<'click'>) => (
  <Beside glyph={hero.spot && <ClickSpot spot={hero.spot} variant={hero.variant} accent={accent} />}>
    {hero.text && (
      <span className="mb-0.5 flex max-w-full self-start rounded-md border border-border bg-background px-2 py-0.5 text-sm text-foreground">
        <span translate="no" className="truncate">
          {hero.text}
        </span>
      </span>
    )}
    {hero.selector && <Code>{hero.selector}</Code>}
    {hero.variant === 'rage' && hero.count !== undefined && (
      <Note className="tabular-nums">
        {plural(hero.count, { one: '# click in a row', other: '# clicks in a row' })}
      </Note>
    )}
    {hero.variant === 'dead' && (
      <Note>
        <Trans>Nothing happened</Trans>
      </Note>
    )}
  </Beside>
)

// ── Forms ───────────────────────────────────────────────────────────────────

// Two fields and a button: a started form has the cursor in its first field, a submitted one its fields filled and
// its button pressed.
const MiniForm = ({ stage, accent }: { stage: HeroOf<'form'>['stage']; accent: string }) => {
  const started = stage === 'start'
  return (
    <svg {...svgProps(40, 36)}>
      <rect
        x={0.5}
        y={0.5}
        width={39}
        height={9}
        rx={2}
        {...OUTLINE}
        style={started ? { stroke: accent } : undefined}
        strokeOpacity={started ? 1 : 0.35}
      />
      {started ? (
        <line x1={5} x2={5} y1={2.75} y2={7.25} style={{ stroke: accent }} strokeWidth={1.25} strokeLinecap="round" />
      ) : (
        <rect x={4} y={4} width={17} height={2} rx={1} fill="currentColor" fillOpacity={0.45} />
      )}
      <rect x={0.5} y={13.5} width={39} height={9} rx={2} {...OUTLINE} />
      {!started && <rect x={4} y={17} width={23} height={2} rx={1} fill="currentColor" fillOpacity={0.45} />}
      <rect
        x={0.5}
        y={26.5}
        width={18}
        height={9}
        rx={2}
        style={{ fill: started ? 'currentColor' : accent }}
        fillOpacity={started ? 0.12 : 0.85}
      />
    </svg>
  )
}

const FormHero = ({ hero, accent }: Drawn<'form'>) => (
  <Beside glyph={<MiniForm stage={hero.stage} accent={accent} />}>
    <Title sent>{hero.name}</Title>
    <Note>{hero.stage === 'start' ? t`Started filling it in` : t`Submitted`}</Note>
    {hero.action && <Code>{hero.action}</Code>}
  </Beside>
)

// ── Errors ──────────────────────────────────────────────────────────────────

// An error as a console prints one: a rule in its severity's colour, then its code, message and where it was thrown.
const ErrorHero = ({ hero }: Drawn<'error'>) => (
  <div className="flex gap-2.5">
    <span className="w-0.5 shrink-0 rounded-full" style={{ background: TONE_COLOR[hero.tone] }} />
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex items-center gap-2 text-xs">
        <span translate={hero.sent ? 'no' : undefined} className={cn('font-medium', TONE_TEXT[hero.tone])}>
          {hero.label}
        </span>
        {hero.handled !== undefined && (
          <Badge variant="outline" className="text-muted-foreground">
            {hero.handled ? t`Caught` : t`Uncaught`}
          </Badge>
        )}
      </div>
      {hero.code && (
        <span translate="no" className="truncate font-mono text-sm text-foreground">
          {hero.code}
        </span>
      )}
      {hero.message && (
        <span translate="no" className="line-clamp-3 text-xs text-foreground [overflow-wrap:anywhere]">
          {hero.message}
        </span>
      )}
      {hero.frame && <Code>{hero.frame}</Code>}
    </div>
  </div>
)

// ── Messages and feedback ───────────────────────────────────────────────────

// A notification banner: unread with a dot when it arrived, tapped when opened, swiped aside when dismissed.
const Banner = ({ state, accent }: { state: HeroOf<'notification'>['state']; accent: string }) => {
  const dismissed = state === 'dismissed'
  return (
    <svg {...svgProps(64, 30)}>
      {dismissed && (
        <rect x={0.5} y={3.5} width={55} height={23} rx={6} {...OUTLINE} strokeOpacity={0.25} strokeDasharray="2 2" />
      )}
      <g transform={dismissed ? 'translate(8 0)' : undefined} opacity={dismissed ? 0.5 : 1}>
        <rect
          x={0.5}
          y={3.5}
          width={55}
          height={23}
          rx={6}
          fill="var(--popover)"
          stroke="currentColor"
          strokeOpacity={0.35}
        />
        <rect x={5} y={8} width={10} height={10} rx={2.5} style={{ fill: accent }} fillOpacity={0.8} />
        <rect x={19} y={9} width={24} height={2.5} rx={1.25} fill="currentColor" fillOpacity={0.45} />
        <rect x={19} y={14.5} width={30} height={2} rx={1} {...SKELETON} />
      </g>
      {state === 'received' && <circle cx={54} cy={4.5} r={3.5} style={{ fill: accent }} />}
      {state === 'clicked' && (
        <>
          <circle cx={40} cy={21} r={6.5} style={{ fill: accent }} fillOpacity={0.2} />
          <circle cx={40} cy={21} r={2.75} style={{ fill: accent }} />
        </>
      )}
    </svg>
  )
}

const notificationLine = (state: HeroOf<'notification'>['state']) =>
  ({ received: t`Received`, clicked: t`Opened`, dismissed: t`Dismissed` })[state]

const NotificationHero = ({ hero, accent }: Drawn<'notification'>) => (
  <Beside glyph={<Banner state={hero.state} accent={accent} />}>
    <Title sent={hero.sent}>{hero.channel ?? t`Notification`}</Title>
    <Note>{notificationLine(hero.state)}</Note>
    {hero.campaign && <Code>{hero.campaign}</Code>}
  </Beside>
)

// NPS reads 0 to 6 as detractors, 7 and 8 as passives, 9 and 10 as promoters.
const npsBand = (score: number) => {
  if (score <= 6) return { label: t`Detractor`, text: 'text-negative', color: 'var(--negative)' }
  if (score <= 8) return { label: t`Passive`, text: 'text-caution', color: 'var(--caution)' }
  return { label: t`Promoter`, text: 'text-positive', color: 'var(--positive)' }
}

// The whole 0 to 10 scale, washed in its bands, with the score given ringed.
const NpsHero = ({ hero }: Drawn<'nps'>) => {
  const { score } = hero
  const band = npsBand(score)
  return (
    <div className="flex w-[15rem] max-w-full flex-col gap-2">
      <div
        className="grid grid-cols-[repeat(auto-fit,minmax(1rem,1fr))] gap-0.5"
        role="img"
        aria-label={t`Scored ${score} out of 10`}
      >
        {Array.from({ length: 11 }, (_, n) => {
          const chosen = n === score
          const color = npsBand(n).color
          return (
            <span
              key={n}
              className={cn(
                'flex h-6 items-center justify-center rounded-[4px] text-xs tabular-nums',
                chosen ? 'text-foreground' : 'text-faint',
              )}
              style={{
                background: tint(color, chosen ? 26 : 12),
                boxShadow: chosen ? `inset 0 0 0 1.5px ${color}` : undefined,
              }}
            >
              {n}
            </span>
          )
        })}
      </div>
      <span className={cn('text-xs font-medium', band.text)}>{band.label}</span>
      {hero.comment && (
        <span translate="no" className="line-clamp-3 text-xs text-foreground [overflow-wrap:anywhere]">
          “{hero.comment}”
        </span>
      )}
    </div>
  )
}

// Feedback in the speech bubble it was written in.
const FeedbackHero = ({ hero }: Drawn<'feedback'>) => (
  <div className="flex flex-col gap-1.5">
    <div className="self-start rounded-xl rounded-bl-sm bg-muted px-3 py-2">
      <span translate="no" className="line-clamp-4 text-sm text-foreground [overflow-wrap:anywhere]">
        {hero.comment}
      </span>
    </div>
    {hero.detail && <Note sent>{hero.detail}</Note>}
  </div>
)

// ── Apps and billing ────────────────────────────────────────────────────────

const center = (a: Area) => ({ cx: a.x + a.w / 2, cy: a.y + a.h / 2 })

// What an app's screen shows in each state its lifecycle events name.
const STATE_CONTENT: Record<AppState, Content> = {
  // Launching: the screen lit in the app's colour, its icon in the middle.
  open: (a, accent) => {
    const { cx, cy } = center(a)
    const size = Math.min(a.w, a.h) * 0.4
    const top = cy - size / 2 - a.h * 0.07
    return (
      <>
        <rect x={a.x} y={a.y} width={a.w} height={a.h} rx={1.5} style={{ fill: tint(accent, 16) }} />
        <rect
          x={cx - size / 2}
          y={top}
          width={size}
          height={size}
          rx={size * 0.28}
          style={{ fill: accent }}
          fillOpacity={0.6}
        />
        <rect x={cx - size * 0.6} y={top + size + 2} width={size * 1.2} height={1.6} rx={0.8} {...SKELETON} />
      </>
    )
  },
  // Switched off: the glass dark, a last line of light across it. On a dark card the muted ink would light the glass up,
  // so there it takes the page's own ground, which sits below the card in every dark theme.
  close: (a, accent) => {
    const { cx, cy } = center(a)
    return (
      <>
        <rect x={a.x} y={a.y} width={a.w} height={a.h} rx={1.5} className="fill-current/30 dark:fill-background" />
        <rect
          x={cx - a.w * 0.22}
          y={cy - 0.6}
          width={a.w * 0.44}
          height={1.2}
          rx={0.6}
          style={{ fill: accent }}
          fillOpacity={0.85}
        />
      </>
    )
  },
  // Out of sight: the device's other apps in front, this one shrunk to a card at the bottom.
  background: (a, accent) => {
    const tile = Math.min(a.w / 6, a.h / 4.4)
    const gap = tile * 0.55
    const cols = Math.max(2, Math.floor((a.w + gap) / (tile + gap)) - 1)
    const left = a.x + (a.w - (cols * tile + (cols - 1) * gap)) / 2
    const card = { w: a.w * 0.44, h: a.h * 0.3 }
    return (
      <>
        {[0, 1].flatMap(row =>
          Array.from({ length: cols }, (_, col) => (
            <rect
              key={`${row}-${col}`}
              x={left + col * (tile + gap)}
              y={a.y + 1.5 + row * (tile + gap)}
              width={tile}
              height={tile}
              rx={tile * 0.28}
              {...SKELETON}
            />
          )),
        )}
        <rect
          x={a.x + (a.w - card.w) / 2}
          y={a.y + a.h - card.h - 1}
          width={card.w}
          height={card.h}
          rx={1.5}
          style={{ fill: tint(accent, 24), stroke: accent }}
          strokeOpacity={0.6}
        />
      </>
    )
  },
  // Back in front: the app filling the screen again.
  foreground: (a, accent) => (
    <>
      <rect x={a.x} y={a.y} width={a.w} height={a.h} rx={1.5} style={{ fill: tint(accent, 10) }} />
      {appScreen(a, accent)}
    </>
  ),
}

// Leaving and coming back look alike on the screen; the mark says which way the app went.
const STATE_MARK: Partial<Record<AppState, LucideIcon>> = { background: ArrowDown, foreground: ArrowUp }

// An app's version, then its build: "2.4.0 · build 112".
const buildLine = (version?: string, build?: string) =>
  [version, build && t`build ${build}`].filter(Boolean).join(' · ')

const appStateTitle = ({ state, name }: HeroOf<'app-state'>) => {
  const app = name && <Sent>{name}</Sent>
  switch (state) {
    case 'open':
      return app ? <Trans>Opened {app}</Trans> : t`Opened the app`
    case 'close':
      return app ? <Trans>Closed {app}</Trans> : t`Closed the app`
    case 'background':
      return app ? <Trans>{app} went to the background</Trans> : t`The app went to the background`
    case 'foreground':
      return app ? <Trans>{app} came back</Trans> : t`The app came back`
  }
}

const AppStateHero = ({ hero, accent }: Drawn<'app-state'>) => {
  const line = buildLine(hero.version, hero.build)
  return (
    <Beside
      glyph={
        <DeviceDrawing
          device={hero.device}
          accent={accent}
          content={STATE_CONTENT[hero.state]}
          mark={STATE_MARK[hero.state]}
        />
      }
    >
      <Title>{appStateTitle(hero)}</Title>
      {line && <Note className="tabular-nums">{line}</Note>}
    </Beside>
  )
}

// The device by its maker, "Samsung phone". A plain screen names no device.
const deviceLine = (device: DeviceKind, maker?: string) => {
  switch (device) {
    case 'phone':
      return maker ? t`${maker} phone` : t`phone`
    case 'tv':
      return maker ? t`${maker} TV` : t({ message: 'TV', context: "among a device's details" })
    case 'desktop':
      return maker ? t`${maker} computer` : t`computer`
    case 'screen':
      return maker
  }
}

// What an app event came from, as the page is for a web one: the app's name, its package in the bar a page's address
// takes, then its build and the device it ran on.
const AppHero = ({ hero }: Drawn<'app'>) => {
  const line = [buildLine(hero.version, hero.build), deviceLine(hero.device, hero.maker)].filter(Boolean).join(' · ')
  return (
    <div className="flex flex-col gap-2">
      {hero.name && <Title sent>{hero.name}</Title>}
      {hero.id && (
        <div translate="no" className="rounded-md bg-muted/70 px-2 py-1 text-xs">
          <span className="line-clamp-2 font-mono text-foreground [overflow-wrap:anywhere]">
            {breakable(hero.id, CODE_BREAKS)}
          </span>
        </div>
      )}
      {line && <Note className="tabular-nums">{line}</Note>}
    </div>
  )
}

const ReleaseHero = ({ hero, accent }: Drawn<'release'>) => {
  const { previous } = hero
  const version = hero.version && <Sent>{hero.version}</Sent>
  const store = hero.source && <Sent>{hero.source}</Sent>
  const change = previous ? t({ message: 'Updated', context: 'an app' }) : t`Installed`
  return (
    <Beside glyph={<IconTile icon={previous ? RefreshCw : Download} color={accent} />}>
      {previous ? (
        <Change from={previous} to={version || t`new`} className="tabular-nums" />
      ) : (
        <Title className="tabular-nums">
          <Trans>Version {version}</Trans>
        </Title>
      )}
      <Note>{store ? <Trans>From {store}</Trans> : change}</Note>
    </Beside>
  )
}

// A card for anything billed: the plan on its face, the state in its tone.
const PlanCard = ({ accent, tone }: { accent: string; tone: Tone }) => (
  <svg {...svgProps(40, 28)}>
    <rect
      x={0.5}
      y={0.5}
      width={39}
      height={27}
      rx={4}
      style={{ fill: tint(accent, 10) }}
      stroke="currentColor"
      strokeOpacity={0.35}
    />
    <rect
      x={1}
      y={6}
      width={38}
      height={4.5}
      style={{ fill: tone === 'neutral' ? accent : TONE_COLOR[tone] }}
      fillOpacity={0.55}
    />
    <rect x={5} y={16} width={8} height={6} rx={1.5} {...SKELETON} fillOpacity={0.35} />
    <rect x={17} y={18} width={17} height={2} rx={1} {...SKELETON} />
  </svg>
)

const BillingHero = ({ hero, accent }: Drawn<'billing'>) => (
  <Beside glyph={<PlanCard accent={accent} tone={hero.tone} />}>
    {hero.previous && hero.plan ? (
      <Change from={hero.previous} to={<Sent>{hero.plan}</Sent>} />
    ) : (
      hero.plan && <Title sent>{hero.plan}</Title>
    )}
    {hero.money &&
      (hero.plan ? <Note className="text-foreground tabular-nums">{hero.money}</Note> : <Figure>{hero.money}</Figure>)}
    <Note className={TONE_TEXT[hero.tone]}>
      <WithReason what={hero.state} reason={hero.reason} />
    </Note>
  </Beside>
)

// ── Chat ────────────────────────────────────────────────────────────────────

type MessageHeroData = HeroOf<'message'>

const BUBBLE_GREY = tint('var(--muted-foreground)', 16)

// What a message held, drawn inside its bubble.
const BubbleContent = ({ shape }: { shape?: MessageHeroData['shape'] }) => {
  switch (shape) {
    case 'image':
      return (
        <g fill="currentColor" fillOpacity={0.4}>
          <path d="M8 20l6.5-7.5 4.5 4.5 3-3 6 6Z" />
          <circle cx={25} cy={8.5} r={2.25} />
        </g>
      )
    case 'video':
      return <path d="M16.5 7.5v11l9-5.5Z" fill="currentColor" fillOpacity={0.45} />
    case 'audio':
      return (
        <g fill="currentColor" fillOpacity={0.4}>
          {[4, 9, 13, 7, 11, 5, 9, 4].map((height, i) => (
            <rect key={`${i}-${height}`} x={7 + i * 3.5} y={13 - height / 2} width={2} height={height} rx={1} />
          ))}
        </g>
      )
    case 'file':
      return (
        <>
          <path d="M7.5 6.5h6l3 3v10h-9Z" {...OUTLINE} strokeOpacity={0.55} />
          <rect x={20} y={10} width={13} height={2} rx={1} fill="currentColor" fillOpacity={0.4} />
          <rect x={20} y={14.5} width={8} height={2} rx={1} {...SKELETON} />
        </>
      )
    default:
      return (
        <g fill="currentColor" fillOpacity={0.4}>
          <rect x={7} y={8.5} width={24} height={2.5} rx={1.25} />
          <rect x={7} y={14.5} width={16} height={2.5} rx={1.25} />
        </g>
      )
  }
}

// One message in its bubble: someone else's on the left, the person's own on the right, tail at the bottom. A system
// message is a pill in the middle, and a deleted one only its dashed outline.
const Bubble = ({
  own,
  fill,
  shape,
  deleted,
}: {
  own: boolean
  fill: string
  shape?: MessageHeroData['shape']
  deleted?: boolean
}) => {
  const left = own ? 0 : 4
  if (deleted) {
    return (
      <svg {...svgProps(44, 30)}>
        <rect x={left + 0.5} y={0.5} width={39} height={25} rx={7.5} {...OUTLINE} strokeDasharray="3 2" />
      </svg>
    )
  }
  if (shape === 'system') {
    return (
      <svg {...svgProps(44, 30)}>
        <rect x={2} y={8} width={40} height={14} rx={7} style={{ fill }} />
        <rect x={11} y={14} width={22} height={2} rx={1} fill="currentColor" fillOpacity={0.4} />
      </svg>
    )
  }
  return (
    <svg {...svgProps(44, 30)}>
      <g style={{ fill }}>
        <rect x={left} y={0} width={40} height={26} rx={8} />
        <path d={own ? 'M30 26c6 0 10 1.5 14 4-2.5-3-4-6.5-4-13Z' : 'M14 26c-6 0-10 1.5-14 4 2.5-3 4-6.5 4-13Z'} />
      </g>
      <g transform={own ? undefined : 'translate(4 0)'}>
        <BubbleContent shape={shape} />
      </g>
    </svg>
  )
}

// The mark a chat app puts on a message for what happened to it.
const MESSAGE_MARKS: Partial<Record<MessageHeroData['action'], LucideIcon>> = {
  sent: Check,
  read: CheckCheck,
  failed: AlertCircle,
  deleted: Trash2,
  edited: Pencil,
  pinned: Pin,
  unpinned: PinOff,
}

const messageFill = (action: MessageHeroData['action'], accent: string) => {
  if (action === 'received') return BUBBLE_GREY
  if (action === 'failed') return tint('var(--negative)', 14)
  return tint(accent, 22)
}

const markColor = (action: MessageHeroData['action'], accent: string) => {
  if (action === 'failed') return 'var(--negative)'
  if (action === 'deleted' || action === 'unpinned') return 'var(--muted-foreground)'
  return accent
}

const MessageHero = ({ hero, accent }: Drawn<'message'>) => {
  const mark = MESSAGE_MARKS[hero.action]
  const where = whereLine(hero.place, hero.thread)
  const counts = [
    hero.characters !== undefined && plural(hero.characters, { one: '# character', other: '# characters' }),
    hero.attachments !== undefined && plural(hero.attachments, { one: '# attachment', other: '# attachments' }),
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <Beside
      glyph={
        <span className="relative flex shrink-0">
          <Bubble
            own={hero.action !== 'received'}
            fill={messageFill(hero.action, accent)}
            shape={hero.shape}
            deleted={hero.action === 'deleted'}
          />
          {mark && <Mark icon={mark} color={markColor(hero.action, accent)} />}
        </span>
      }
    >
      <Title>{messageTitle(hero.action, hero.shape ?? hero.noun)}</Title>
      {where && <LongNote>{where}</LongNote>}
      {counts && <Note className="tabular-nums">{counts}</Note>}
      {hero.reason && (
        <Note sent className={cn(hero.action === 'failed' && 'text-negative')}>
          {hero.reason}
        </Note>
      )}
    </Beside>
  )
}

// A reaction under the message it was left on, as chat apps show it: tinted while it stands, dashed and struck
// through once removed.
const ReactionHero = ({ hero, accent }: Drawn<'reaction'>) => (
  <Beside
    glyph={
      <span className="flex shrink-0 flex-col items-start">
        <Bubble own={false} fill={BUBBLE_GREY} />
        <span
          translate="no"
          className={cn(
            '-mt-2.5 ml-3 max-w-[7rem] truncate rounded-full border px-2 text-sm leading-6 text-foreground',
            hero.removed && 'border-dashed text-muted-foreground line-through',
          )}
          style={
            hero.removed
              ? { borderColor: 'var(--muted-foreground)', background: 'var(--popover)' }
              : { borderColor: accent, background: tint(accent, 14) }
          }
        >
          {hero.reaction}
        </span>
      </span>
    }
  >
    <Title>{hero.removed ? t`Removed the reaction` : t`Reacted to a message`}</Title>
  </Beside>
)

// The bubble chat apps show while someone types: its dots lit while they type, grey once they stop.
const TypingBubble = ({ stopped, accent }: { stopped: boolean; accent: string }) => (
  <svg {...svgProps(40, 30)}>
    <g style={{ fill: BUBBLE_GREY }}>
      <circle cx={2.5} cy={27.5} r={2} />
      <circle cx={8} cy={22.5} r={3} />
      <rect x={6} y={0} width={34} height={22} rx={11} />
    </g>
    {[15, 23, 31].map((cx, i) => (
      <circle
        key={cx}
        cx={cx}
        cy={11}
        r={2.75}
        style={{ fill: stopped ? 'currentColor' : accent }}
        fillOpacity={stopped ? 0.3 : 1 - i * 0.3}
      />
    ))}
  </svg>
)

const TypingHero = ({ hero, accent }: Drawn<'typing'>) => (
  <Beside glyph={<TypingBubble stopped={hero.stopped} accent={accent} />}>
    <Title>{hero.stopped ? t`Stopped typing` : t`Started typing`}</Title>
    <Note>{whereLine(hero.place)}</Note>
  </Beside>
)

// A person, as an avatar draws one: head and shoulders in a circle, ringed in the card's colour so a stack of them
// stays apart.
const Person = ({ cx, cy, r, fill }: { cx: number; cy: number; r: number; fill: string }) => (
  <g>
    <circle cx={cx} cy={cy} r={r + 1.25} fill="var(--popover)" />
    <circle cx={cx} cy={cy} r={r} style={{ fill }} />
    <g fill="currentColor" fillOpacity={0.55}>
      <circle cx={cx} cy={cy - r * 0.25} r={r * 0.34} />
      <path d={`M${cx - r * 0.56} ${cy + r * 0.75}a${r * 0.56} ${r * 0.56} 0 0 1 ${r * 1.12} 0Z`} />
    </g>
  </g>
)

// One person, for what happens to someone's account or membership.
const PersonGlyph = ({ accent }: { accent: string }) => (
  <svg {...svgProps(30, 30)}>
    <Person cx={15} cy={15} r={13} fill={tint(accent, 30)} />
  </svg>
)

const AVATAR_R = 10
const AVATAR_STEP = 13

// The people in a conversation as an avatar stack, one each up to three, so a mark on the corner clears the last
// face. With no count, two: people talking.
const Avatars = ({ count, accent }: { count?: number; accent: string }) => {
  const drawn = Math.min(Math.max(count ?? 2, 1), 3)
  const size = AVATAR_R * 2 + 3
  return (
    <svg {...svgProps(size + (drawn - 1) * AVATAR_STEP, size)}>
      {Array.from({ length: drawn }, (_, i) => (
        <Person
          key={i}
          cx={AVATAR_R + 1.5 + i * AVATAR_STEP}
          cy={AVATAR_R + 1.5}
          r={AVATAR_R}
          fill={i === 0 ? tint(accent, 30) : BUBBLE_GREY}
        />
      ))}
    </svg>
  )
}

const CONVERSATION_MARKS = {
  created: Plus,
  joined: LogIn,
  left: LogOut,
  deleted: Trash2,
  archived: Archive,
  unarchived: ArchiveRestore,
}

const ConversationHero = ({ hero, accent }: Drawn<'conversation'>) => (
  <Beside
    glyph={
      <span className="relative flex shrink-0">
        <Avatars count={hero.people} accent={accent} />
        <Mark icon={CONVERSATION_MARKS[hero.action]} color={accent} />
      </span>
    }
  >
    <Title>{conversationTitle(hero.action, hero.place)}</Title>
    {hero.people !== undefined && (
      <Note className="tabular-nums">{plural(hero.people, { one: '# person', other: '# people' })}</Note>
    )}
    {hero.reason && <Note sent>{hero.reason}</Note>}
  </Beside>
)

const MEMBER_MARKS = { added: Plus, removed: Minus, role: Shield, muted: BellOff }

// What happened to a member, in words: the role change is drawn as one.
const MemberWords = ({ hero }: { hero: HeroOf<'member'> }) => {
  switch (hero.change) {
    case 'added':
      return (
        <>
          <Title>{t`Added to the chat`}</Title>
          <RoleNote role={hero.role} />
        </>
      )
    case 'removed':
      return (
        <>
          <Title>{t`Removed from the chat`}</Title>
          <Note sent>{hero.reason}</Note>
        </>
      )
    case 'role': {
      const role = <Sent>{hero.role}</Sent>
      return (
        <>
          {hero.previous ? (
            <Change from={hero.previous} to={role} />
          ) : (
            <Title>
              <Trans>Now {role}</Trans>
            </Title>
          )}
          <Note>{hero.scope === 'chat' ? t`In the chat` : t`In the workspace`}</Note>
        </>
      )
    }
    case 'muted': {
      const { until } = hero
      return (
        <>
          <Title>{until ? t`Muted for ${until}` : t`Muted indefinitely`}</Title>
          <Note>{t`In the chat`}</Note>
        </>
      )
    }
  }
}

const MemberHero = ({ hero, accent }: Drawn<'member'>) => (
  <Beside glyph={<Marked glyph={<PersonGlyph accent={accent} />} mark={MEMBER_MARKS[hero.change]} color={accent} />}>
    <MemberWords hero={hero} />
  </Beside>
)

const CALL_ICONS = { audio: Phone, video: Video, screen: MonitorUp }

const callTitle = ({ medium, label }: HeroOf<'call'>) => {
  if (label) return <Sent>{label}</Sent>
  if (!medium) return t`Call`
  return { audio: t`Audio call`, video: t`Video call`, screen: t`Screen share` }[medium]
}

const callLine = ({ action, duration }: HeroOf<'call'>) => {
  if (action === 'started') return t`Started`
  if (action === 'joined') return t`Joined`
  return duration ? t`Left after ${duration}` : t`Left`
}

// A call by its own button: the one that starts or joins it, or the red one that hangs up.
const CallHero = ({ hero, accent }: Drawn<'call'>) => {
  const left = hero.action === 'left'
  const hangUp = hero.medium === 'screen' ? MonitorOff : PhoneOff
  return (
    <Beside
      glyph={
        left ? (
          <IconTile icon={hangUp} color="var(--negative)" round strength={12} />
        ) : (
          <IconTile icon={CALL_ICONS[hero.medium ?? 'audio']} color={accent} round />
        )
      }
    >
      <Title>{callTitle(hero)}</Title>
      <Note className="tabular-nums">{callLine(hero)}</Note>
    </Beside>
  )
}

const BlockedHero = ({ hero, accent }: Drawn<'blocked'>) => (
  <Beside glyph={<Marked glyph={<PersonGlyph accent={accent} />} mark={Ban} color={accent} />}>
    <Title>
      <Trans>Blocked a user</Trans>
    </Title>
    {hero.user && <Code>{hero.user}</Code>}
  </Beside>
)

// A recording by its light, red as a recording light is everywhere, like the call drawing's hang-up.
const RecordingHero = () => (
  <Beside
    glyph={
      <span
        className="flex size-9 shrink-0 items-center justify-center rounded-full"
        style={{ background: tint('var(--negative)', 12) }}
      >
        <span className="size-2.5 rounded-full bg-negative" />
      </span>
    }
  >
    <Title>
      <Trans>Recording</Trans>
    </Title>
    <Note>
      <Trans>Started</Trans>
    </Note>
  </Beside>
)

// ── Files and exports ───────────────────────────────────────────────────────

// The longest format that fits on a file's label; a longer one says itself in the line beside.
const FORMAT_LABEL_MAX = 6

// A file as a file manager draws one: the page with its format on a label, and an arrow for the way it went.
const FileGlyph = ({ up, format, accent }: { up: boolean; format?: string; accent: string }) => (
  <span className="relative flex shrink-0">
    <Page>
      <path
        d={up ? 'M13 20V10m-4 4 4-4 4 4' : 'M13 10v10m-4-4 4 4 4-4'}
        fill="none"
        style={{ stroke: accent }}
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Page>
    {format && (
      <span
        className="absolute bottom-0 -left-2 rounded-[4px] px-1 text-xs leading-4 font-medium text-foreground"
        style={{ background: tint(accent, 24) }}
      >
        {format}
      </span>
    )}
  </span>
)

const FileHero = ({ hero, accent }: Drawn<'file'>) => {
  const label = hero.format && hero.format.length <= FORMAT_LABEL_MAX ? hero.format : undefined
  const line = [hero.direction === 'up' ? t`Uploaded` : t`Downloaded`, !label && hero.format, hero.size]
    .filter(Boolean)
    .join(' · ')
  return (
    <Beside glyph={<FileGlyph up={hero.direction === 'up'} format={label} accent={accent} />}>
      {hero.name ? <Title sent>{hero.name}</Title> : hero.attachment && <Title>{t`Chat attachment`}</Title>}
      <Note className="tabular-nums">{line}</Note>
    </Beside>
  )
}

// An export as the file it is becoming: its bar part-way while it was being made, full once it was done.
const ExportHero = ({ hero, accent }: Drawn<'export'>) => (
  <Beside
    glyph={
      <Page>
        {[14, 18, 11].map((width, i) => (
          <rect key={width} x={5} y={14 + i * 4.5} width={width} height={2} rx={1} {...SKELETON} />
        ))}
        <rect x={5} y={30} width={20} height={3} rx={1.5} fill="currentColor" fillOpacity={0.15} />
        <rect x={5} y={30} width={hero.done ? 20 : 8} height={3} rx={1.5} style={{ fill: accent }} />
      </Page>
    }
  >
    <Title>{hero.name ?? t`Export`}</Title>
    <Note className="tabular-nums">
      {hero.done ? [t`Finished`, hero.size].filter(Boolean).join(' · ') : t`Started`}
    </Note>
  </Beside>
)

// ── Accounts and sharing ────────────────────────────────────────────────────

// A password field with its characters masked, for a reset.
const PasswordField = ({ accent }: { accent: string }) => (
  <svg {...svgProps(40, 22)}>
    <rect x={0.5} y={0.5} width={39} height={21} rx={5} {...OUTLINE} />
    <g style={{ fill: accent }}>
      {[11, 17, 23, 29].map(cx => (
        <circle key={cx} cx={cx} cy={11} r={2} />
      ))}
    </g>
  </svg>
)

const ACCOUNT_MARKS = {
  signup: Plus,
  signin: LogIn,
  signout: LogOut,
  verified: Check,
  'reset-requested': RotateCcw,
  'reset-done': Check,
}

const accountTitle = (action: AccountAction) =>
  ({
    signup: t`Signed up`,
    signin: t`Signed in`,
    signout: t`Signed out`,
    verified: t`Email verified`,
    'reset-requested': t`Password reset`,
    'reset-done': t`Password reset`,
  })[action]

// The person for signing up, in or out, the sealed envelope for an address, and the masked field for a password.
const AccountGlyph = ({ action, accent }: { action: AccountAction; accent: string }) => {
  if (action === 'verified') return <Envelope open={false} accent={accent} />
  if (action === 'reset-requested' || action === 'reset-done') return <PasswordField accent={accent} />
  return <PersonGlyph accent={accent} />
}

const accountLine = (hero: HeroOf<'account'>) => {
  if (hero.method === 'sms') return t`With text message`
  if (hero.method === 'copy_link') return t`With a copied link`
  if (hero.method) {
    const method = <Sent>{hero.method}</Sent>
    return <Trans>With {method}</Trans>
  }
  if (hero.action === 'reset-requested') return t`Requested`
  if (hero.action === 'reset-done') return t({ message: 'Done', context: 'a password reset' })
  return undefined
}

const AccountHero = ({ hero, accent }: Drawn<'account'>) => {
  const line = accountLine(hero)
  const glyph = <AccountGlyph action={hero.action} accent={accent} />
  return (
    <Beside glyph={<Marked glyph={glyph} mark={ACCOUNT_MARKS[hero.action]} color={accent} />}>
      <Title>{accountTitle(hero.action)}</Title>
      {line && <Note>{line}</Note>}
    </Beside>
  )
}

const shareLine = (sent: string) => {
  if (sent === 'sms') return t`Via text message`
  if (sent === 'copy_link') return t`Via a copied link`
  const method = <Sent>{sent}</Sent>
  return <Trans>Via {method}</Trans>
}

// A share by the button that makes one.
const ShareHero = ({ hero, accent }: Drawn<'share'>) => {
  const { content } = hero
  return (
    <Beside glyph={<IconTile icon={Share2} color={accent} round />}>
      <Title>{content ? t`Shared ${content}` : t`Shared`}</Title>
      {hero.method && <Note>{shareLine(hero.method)}</Note>}
    </Beside>
  )
}

// ── Workspaces and access ───────────────────────────────────────────────────

// A workspace's initials, as a workspace switcher shows them: the first letter of its first two words.
const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .map(word => word.match(/[\p{L}\p{N}]/u)?.[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase()

const WORKSPACE_ICONS = { created: Plus, joined: LogIn, deleted: Trash2, setting: Settings }

const WorkspaceTile = ({ hero, accent }: Drawn<'workspace'>) => {
  const initials = hero.name && initialsOf(hero.name)
  if (!initials) return <IconTile icon={WORKSPACE_ICONS[hero.action]} color={accent} />
  return (
    <span
      translate="no"
      className="flex size-9 shrink-0 items-center justify-center rounded-[10px] text-sm font-medium text-foreground"
      style={{ background: tint(accent, 24) }}
    >
      {initials}
    </span>
  )
}

const WorkspaceWords = ({ hero }: { hero: HeroOf<'workspace'> }) => {
  switch (hero.action) {
    case 'created':
      return (
        <>
          {hero.name && <Title sent>{hero.name}</Title>}
          <Note>
            <Trans context="a workspace">Created</Trans>
          </Note>
        </>
      )
    case 'joined':
      return (
        <>
          <Title>
            <Trans>Joined the workspace</Trans>
          </Title>
          {hero.role && <RoleNote role={hero.role} />}
        </>
      )
    case 'deleted':
      return (
        <>
          <Title>
            <Trans>Deleted the workspace</Trans>
          </Title>
          {hero.reason && <Note sent>{hero.reason}</Note>}
        </>
      )
    case 'setting':
      return (
        <>
          {hero.setting && <Title sent>{hero.setting}</Title>}
          <Note>
            <Trans>Setting changed</Trans>
          </Note>
        </>
      )
  }
}

const WorkspaceHero = ({ hero, accent }: Drawn<'workspace'>) => (
  <Beside glyph={<WorkspaceTile hero={hero} accent={accent} />}>
    <WorkspaceWords hero={hero} />
  </Beside>
)

// An invitation as its envelope: sealed when sent, open with the card out once accepted.
const Envelope = ({ open, accent }: { open: boolean; accent: string }) => (
  <svg {...svgProps(40, 32)}>
    {open ? (
      <>
        <path d="M.5 12.5 20 2l19.5 10.5" {...OUTLINE} />
        <rect
          x={6.5}
          y={5.5}
          width={27}
          height={17}
          rx={2}
          fill="var(--popover)"
          stroke="currentColor"
          strokeOpacity={0.35}
        />
        <path
          d="M15 13.5l3.5 3.5 7-7.5"
          fill="none"
          style={{ stroke: accent }}
          strokeWidth={1.75}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M.5 12.5 20 24l19.5-11.5v16a3 3 0 0 1-3 3h-33a3 3 0 0 1-3-3Z"
          fill="var(--popover)"
          stroke="currentColor"
          strokeOpacity={0.35}
          strokeLinejoin="round"
        />
      </>
    ) : (
      <>
        <rect x={0.5} y={6.5} width={39} height={25} rx={3} {...OUTLINE} />
        <path d="M1.5 8 20 20.5 38.5 8" fill="none" style={{ stroke: accent }} strokeWidth={1.25} />
        <circle cx={20} cy={20.5} r={2.75} style={{ fill: accent }} />
      </>
    )}
  </svg>
)

const inviteLine = (hero: HeroOf<'invite'>) => {
  const role = hero.role && <Sent>{hero.role}</Sent>
  if (hero.accepted) return role ? <Trans>Joined as {role}</Trans> : t`Accepted`
  return role ? <Trans>Invited as {role}</Trans> : t`Invited`
}

const InviteHero = ({ hero, accent }: Drawn<'invite'>) => (
  <Beside glyph={<Envelope open={hero.accepted} accent={accent} />}>
    {hero.email && <Title sent>{hero.email}</Title>}
    <Note>{inviteLine(hero)}</Note>
  </Beside>
)

// The customer's app and the one connected to it, with the link between them: whole while connected, broken once
// disconnected. The connected app is drawn by its initial; its own logo would be a request to someone else's host.
const IntegrationGlyph = ({ name, connected, accent }: { name: string; connected: boolean; accent: string }) => (
  <span className="flex shrink-0 items-center" aria-hidden>
    <svg {...svgProps(24, 24)}>
      <rect x={0.5} y={0.5} width={23} height={23} rx={5.5} {...OUTLINE} />
      <rect x={5} y={8} width={12} height={2} rx={1} fill="currentColor" fillOpacity={0.4} />
      <rect x={5} y={13} width={8} height={2} rx={1} {...SKELETON} />
    </svg>
    <svg {...svgProps(14, 24)}>
      {connected ? (
        <line x1={0} x2={14} y1={12} y2={12} style={{ stroke: accent }} strokeWidth={1.5} />
      ) : (
        <path
          d="M1 12h3.5M9.5 12H13"
          stroke="currentColor"
          strokeOpacity={0.45}
          strokeWidth={1.5}
          strokeLinecap="round"
        />
      )}
    </svg>
    <span
      translate="no"
      className={cn(
        'flex size-6 items-center justify-center rounded-md text-xs font-medium',
        connected ? 'text-foreground' : 'text-muted-foreground',
      )}
      style={{ background: connected ? tint(accent, 24) : BUBBLE_GREY }}
    >
      {name.match(/[\p{L}\p{N}]/u)?.[0]?.toUpperCase()}
    </span>
  </span>
)

const IntegrationHero = ({ hero, accent }: Drawn<'integration'>) => (
  <Beside glyph={<IntegrationGlyph name={hero.name} connected={hero.connected} accent={accent} />}>
    <Title sent>{hero.name}</Title>
    <LongNote>
      <WithReason
        what={hero.connected ? t({ message: 'Connected', context: 'an integration' }) : t`Disconnected`}
        reason={hero.reason}
      />
    </LongNote>
  </Beside>
)

// A key: whole when made, struck through once revoked.
const KeyGlyph = ({ revoked, accent }: { revoked: boolean; accent: string }) => {
  const ink = revoked ? 'currentColor' : accent
  return (
    <svg {...svgProps(36, 24)}>
      <g
        fill="none"
        style={{ stroke: ink }}
        strokeOpacity={revoked ? 0.45 : 1}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <circle cx={8} cy={12} r={6.5} />
        <path d="M14.5 12H34M28 12v5M32.5 12v3.5" />
      </g>
      <circle cx={8} cy={12} r={2} style={{ fill: ink }} fillOpacity={revoked ? 0.3 : 0.5} />
      {revoked && <line x1={4} x2={32} y1={22} y2={2} stroke="currentColor" strokeOpacity={0.7} strokeWidth={1.5} />}
    </svg>
  )
}

const ApiKeyHero = ({ hero, accent }: Drawn<'api-key'>) => (
  <Beside glyph={<KeyGlyph revoked={hero.revoked} accent={accent} />}>
    {hero.name ? <Title sent>{hero.name}</Title> : <Title>{t`API key`}</Title>}
    {hero.revoked ? (
      <Note>
        <WithReason what={t`Revoked`} reason={hero.reason} />
      </Note>
    ) : (
      <span className="flex items-center gap-1.5">
        <Note>
          <Trans context="an API key">Created</Trans>
        </Note>
        {hero.scope && (
          <Badge variant="outline" translate="no" className="text-muted-foreground">
            {hero.scope}
          </Badge>
        )}
      </span>
    )}
  </Beside>
)

// A shield: whole with a tick while two-step sign-in is on, dashed and struck through once it's off.
const ShieldGlyph = ({ on, accent }: { on: boolean; accent: string }) => (
  <svg {...svgProps(30, 34)}>
    <path
      d="M15 1.5 27.5 6v9c0 8-5.3 14.4-12.5 17.5C7.8 29.4 2.5 23 2.5 15V6Z"
      style={on ? { fill: tint(accent, 14), stroke: accent } : { stroke: 'var(--caution)' }}
      fill={on ? undefined : 'none'}
      strokeDasharray={on ? undefined : '3 2'}
      strokeWidth={1.25}
      strokeLinejoin="round"
    />
    {on ? (
      <path
        d="M10 16.5l3.5 3.5 7-7.5"
        fill="none"
        style={{ stroke: accent }}
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    ) : (
      <path d="M9 23 21 9" style={{ stroke: 'var(--caution)' }} strokeWidth={1.5} strokeLinecap="round" />
    )}
  </svg>
)

const MfaHero = ({ hero, accent }: Drawn<'mfa'>) => (
  <Beside glyph={<ShieldGlyph on={hero.enabled} accent={accent} />}>
    <Title sent={hero.sent}>{hero.method}</Title>
    <Note className={hero.enabled ? undefined : 'text-caution'}>
      {hero.enabled ? t`Two-step sign-in turned on` : t`Two-step sign-in turned off`}
    </Note>
  </Beside>
)

// A bank card, its chip lit while it's on file, dashed once removed.
const BankCard = ({ removed, accent }: { removed: boolean; accent: string }) => (
  <svg {...svgProps(40, 28)}>
    <rect
      x={0.5}
      y={0.5}
      width={39}
      height={27}
      rx={4}
      style={removed ? undefined : { fill: tint(accent, 10) }}
      fill={removed ? 'none' : undefined}
      stroke="currentColor"
      strokeOpacity={0.35}
      strokeDasharray={removed ? '3 2' : undefined}
    />
    <rect
      x={5}
      y={7}
      width={8}
      height={6}
      rx={1.5}
      style={{ fill: removed ? 'currentColor' : accent }}
      fillOpacity={removed ? 0.2 : 0.6}
    />
    {[5, 13.5, 22, 30.5].map(x => (
      <rect key={x} x={x} y={19} width={5.5} height={2} rx={1} {...SKELETON} />
    ))}
  </svg>
)

const PaymentMethodHero = ({ hero, accent }: Drawn<'payment-method'>) => (
  <Beside glyph={<BankCard removed={hero.removed} accent={accent} />}>
    <Title sent>{hero.method}</Title>
    <Note>{hero.removed ? t`Removed` : t`Added`}</Note>
  </Beside>
)

// ── Support, surveys and features ───────────────────────────────────────────

// A ticket as the stub it's named after, notched and perforated: lines of text while open, a tick once resolved.
const TicketGlyph = ({ resolved, accent }: { resolved: boolean; accent: string }) => {
  const color = resolved ? 'var(--positive)' : accent
  return (
    <svg {...svgProps(40, 28)}>
      <path
        d="M3.5 .5h33a3 3 0 0 1 3 3v6a4.5 4.5 0 0 0 0 9v6a3 3 0 0 1-3 3h-33a3 3 0 0 1-3-3v-6a4.5 4.5 0 0 0 0-9v-6a3 3 0 0 1 3-3Z"
        style={{ fill: tint(color, 12) }}
        stroke="currentColor"
        strokeOpacity={0.35}
      />
      <line x1={29.5} x2={29.5} y1={4} y2={24} stroke="currentColor" strokeOpacity={0.3} strokeDasharray="2 2" />
      {resolved ? (
        <path
          d="M10 14l4 4 8-8.5"
          fill="none"
          style={{ stroke: color }}
          strokeWidth={1.75}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : (
        <>
          <rect x={7} y={9} width={16} height={2.5} rx={1.25} style={{ fill: color }} fillOpacity={0.6} />
          <rect x={7} y={15} width={11} height={2} rx={1} {...SKELETON} />
        </>
      )}
    </svg>
  )
}

// Priority as signal bars, the way issue trackers draw it: as many lit as it is urgent, in its tone.
const PriorityBars = ({ level, tone }: { level: number; tone: Tone }) => (
  <svg {...svgProps(13, 12)}>
    {[3, 5.5, 8, 10.5].map((height, i) => (
      <rect
        key={height}
        x={i * 3.5}
        y={12 - height}
        width={2.25}
        height={height}
        rx={0.75}
        style={{ fill: i < level ? TONE_COLOR[tone] : 'currentColor' }}
        fillOpacity={i < level ? 0.9 : 0.2}
      />
    ))}
  </svg>
)

const TicketHero = ({ hero, accent }: Drawn<'ticket'>) => {
  const tone = hero.tone ?? 'neutral'
  const priority = hero.priority && <Sent>{hero.priority}</Sent>
  return (
    <Beside glyph={<TicketGlyph resolved={hero.resolved} accent={accent} />}>
      {hero.resolved ? (
        <>
          {hero.resolution && <Title sent>{hero.resolution}</Title>}
          <Note className="text-positive">
            <Trans>Resolved</Trans>
          </Note>
        </>
      ) : (
        <>
          {hero.category ? <Title sent>{hero.category}</Title> : <Title>{t`Support ticket`}</Title>}
          {priority && (
            <span className={cn('flex items-center gap-1.5 text-xs', TONE_TEXT[tone])}>
              {hero.level !== undefined && <PriorityBars level={hero.level} tone={tone} />}
              <span className="truncate">
                <Trans>{priority} priority</Trans>
              </span>
            </span>
          )}
        </>
      )}
    </Beside>
  )
}

// Support's headset beside the topic the chat was opened about, as a call is drawn.
const SupportChatHero = ({ hero, accent }: Drawn<'support-chat'>) => (
  <Beside glyph={<IconTile icon={Headset} color={accent} round />}>
    <Title sent>{hero.topic}</Title>
    <Note>
      <Trans>Started a chat with support</Trans>
    </Note>
  </Beside>
)

// A questionnaire with a choice on each question: the first in focus once begun, every one filled once complete.
const Questionnaire = ({ done, questions, accent }: { done: boolean; questions?: number; accent: string }) => {
  const rows = Math.min(Math.max(questions ?? 4, 1), 5)
  return (
    <svg {...svgProps(30, 38)}>
      <rect x={0.5} y={0.5} width={29} height={37} rx={3} {...OUTLINE} />
      {Array.from({ length: rows }, (_, i) => {
        const y = 6 + i * 6.5
        const focused = !done && i === 0
        return (
          <g key={y}>
            <circle
              cx={7}
              cy={y + 1}
              r={2.25}
              style={done ? { fill: accent } : { stroke: focused ? accent : 'currentColor' }}
              fill={done ? undefined : 'none'}
              strokeOpacity={focused ? 1 : 0.45}
            />
            <rect x={12} y={y} width={i % 2 ? 10 : 13} height={2} rx={1} {...SKELETON} />
          </g>
        )
      })}
    </svg>
  )
}

const surveyLine = (hero: HeroOf<'survey'>) => {
  if (!hero.done) return t`Started`
  if (hero.questions === undefined) return t`Completed`
  return plural(hero.questions, { one: 'Answered # question', other: 'Answered # questions' })
}

// A survey is known only by its id.
const SurveyHero = ({ hero, accent }: Drawn<'survey'>) => (
  <Beside glyph={<Questionnaire done={hero.done} questions={hero.questions} accent={accent} />}>
    <Title sent className="font-mono">
      {hero.name}
    </Title>
    <Note className="tabular-nums">{surveyLine(hero)}</Note>
  </Beside>
)

// A feature as the control it is used through, pressed.
const FeatureHero = ({ hero, accent }: Drawn<'feature'>) => (
  <div className="flex flex-col gap-2">
    <span className="relative mr-2 mb-1 flex max-w-full self-start">
      <span
        translate="no"
        className="truncate rounded-md border px-2.5 py-1 text-sm text-foreground"
        style={{ background: tint(accent, 12), borderColor: tint(accent, 45) }}
      >
        {hero.name}
      </span>
      <MousePointer2
        aria-hidden
        className="absolute -right-2 -bottom-2 size-4"
        style={{ color: accent, fill: accent }}
      />
    </span>
    {hero.id && <Code>{hero.id}</Code>}
  </div>
)

// ── Ads ─────────────────────────────────────────────────────────────────────

const AdSpendHero = ({ hero, accent }: Drawn<'ad-spend'>) => {
  const { shown, clicks } = hero
  const reach = [
    shown !== undefined && plural(shown, { one: '# shown', other: '# shown' }),
    clicks !== undefined && plural(clicks, { one: '# click', other: '# clicks' }),
  ].filter(Boolean)
  return (
    <Beside glyph={<IconTile icon={Megaphone} color={accent} />}>
      <Figure>{hero.cost}</Figure>
      {hero.campaign && (
        <Note sent className="text-foreground">
          {hero.campaign}
        </Note>
      )}
      {reach.length > 0 && (
        <Note className="tabular-nums">
          <Facts facts={reach} />
        </Note>
      )}
    </Beside>
  )
}

// A screen of the app with an ad along its foot.
const adScreen: Content = (a, accent) => (
  <>
    {contentLines(a)}
    <rect x={a.x} y={a.y + a.h * 0.7} width={a.w} height={a.h * 0.3} rx={1.5} style={{ fill: accent }} />
  </>
)

const AdHero = ({ hero, accent }: Drawn<'ad'>) => (
  <Beside glyph={<DeviceDrawing device={hero.device} accent={accent} content={adScreen} />}>
    {hero.earned && <Figure>{hero.earned}</Figure>}
    {hero.format && (
      <Note sent className="text-foreground">
        {hero.format}
      </Note>
    )}
    {hero.placement && <Code>{hero.placement}</Code>}
  </Beside>
)

// ── AI assistants ───────────────────────────────────────────────────────────

// On a phone the text gets a third of the card's width. So a name has the lines that 60 letters need there, since two
// tools can differ in their last word only, and what happened is never cut.
const CodeTitle = ({ name, mono }: { name: string; mono?: boolean }) => (
  <Title sent className={cn('line-clamp-6', mono && 'font-mono')}>
    {breakable(name, CODE_BREAKS)}
  </Title>
)

const Happened = ({ children, className }: { children: ReactNode; className?: string }) => (
  <LongNote className={cn('line-clamp-none', className)}>{children}</LongNote>
)

const Assistant = ({ name }: { name?: string }) =>
  name && (
    <LongNote>
      <Sent>{name}</Sent>
    </LongNote>
  )

const Failure = ({ took, error }: { took?: string; error?: string }) => (
  <>
    <Happened className="text-negative tabular-nums">{took ? t`Failed after ${took}` : t`Failed`}</Happened>
    {error && (
      <LongNote className="line-clamp-4 font-mono">
        <Sent>{breakable(error, CODE_BREAKS)}</Sent>
      </LongNote>
    )}
  </>
)

const OUTCOME_MARKS: Record<McpOutcome, { mark: LucideIcon; color?: string }> = {
  done: { mark: Check },
  failed: { mark: X, color: 'var(--negative)' },
  declined: { mark: Hand, color: 'var(--caution)' },
  canceled: { mark: X, color: 'var(--muted-foreground)' },
}

// The assistant with the star that stands for AI, its call and the tool: in the event's colour when it worked, in red
// when it failed. A call that the person refused has a broken line and a grey tool.
const ToolCall = ({ outcome, accent }: { outcome: McpOutcome; accent: string }) => {
  const { mark, color = accent } = OUTCOME_MARKS[outcome]
  const refused = outcome === 'declined' || outcome === 'canceled'
  const ink = refused ? 'var(--muted-foreground)' : color
  return (
    <span className="mr-1.5 flex shrink-0 items-center" aria-hidden>
      <svg {...svgProps(42, 24)}>
        <circle cx={12} cy={12} r={11.5} {...OUTLINE} />
        <path
          d="M12 6c.7 3.5 2.5 5.3 6 6-3.5.7-5.3 2.5-6 6-.7-3.5-2.5-5.3-6-6 3.5-.7 5.3-2.5 6-6Z"
          fill="currentColor"
          fillOpacity={0.6}
        />
        <line
          x1={26}
          x2={40}
          y1={12}
          y2={12}
          style={{ stroke: ink }}
          strokeOpacity={refused ? 0.5 : 1}
          strokeWidth={1.5}
          strokeLinecap="round"
          strokeDasharray={refused ? '2 3.5' : undefined}
        />
      </svg>
      <span
        className="relative ml-0.5 flex size-8 items-center justify-center rounded-[9px]"
        style={{ background: refused ? BUBBLE_GREY : tint(color, 16) }}
      >
        <Wrench className="size-4" style={{ color: ink }} />
        <Mark icon={mark} color={color} />
      </span>
    </span>
  )
}

const McpToolHero = ({ hero, accent }: Drawn<'mcp-tool'>) => {
  const { outcome, took } = hero
  return (
    <Beside glyph={<ToolCall outcome={outcome} accent={accent} />}>
      <CodeTitle name={hero.name} mono />
      {outcome === 'done' && (
        <Happened className="tabular-nums">{took ? t`Answered in ${took}` : t`Answered`}</Happened>
      )}
      {outcome === 'failed' && <Failure took={took} error={hero.error} />}
      {outcome === 'declined' && <Happened className="text-caution">{t`The person said no`}</Happened>}
      {outcome === 'canceled' && <Happened>{t`The person closed the question`}</Happened>}
      <Assistant name={hero.client} />
    </Beside>
  )
}

// The list the assistant got, with a line for each tool up to four.
const ToolList = ({ count, accent }: { count: number; accent: string }) => (
  <svg {...svgProps(42, 38)}>
    <rect x={0.5} y={0.5} width={41} height={37} rx={4.5} {...OUTLINE} />
    {[19, 14, 21, 12].slice(0, count).map((width, i) => (
      <g key={width}>
        <rect x={5.5} y={5.5 + i * 7.5} width={4.5} height={4.5} rx={1.5} style={{ fill: accent }} />
        <rect x={14} y={6.75 + i * 7.5} width={width} height={2} rx={1} {...SKELETON} />
      </g>
    ))}
  </svg>
)

const McpToolsHero = ({ hero, accent }: Drawn<'mcp-tools'>) => (
  <Beside glyph={<ToolList count={hero.count} accent={accent} />}>
    <Title className="tabular-nums">{plural(hero.count, { one: '# tool', other: '# tools' })}</Title>
    <Happened>{t`Shown to the assistant`}</Happened>
    <Assistant name={hero.client} />
  </Beside>
)

// A page of the server's, with the passage that was read in the event's colour.
const ReadPage = ({ failed, accent }: { failed: boolean; accent: string }) => {
  const read = { style: { fill: accent }, fillOpacity: 0.9 }
  const page = (
    <Page>
      <rect x={6} y={14} width={10} height={2} rx={1} {...SKELETON} />
      {!failed && <rect x={4} y={18} width={22} height={9.5} rx={2} style={{ fill: accent }} fillOpacity={0.18} />}
      <rect x={6} y={20} width={17} height={2} rx={1} {...(failed ? SKELETON : read)} />
      <rect x={6} y={24} width={12} height={2} rx={1} {...(failed ? SKELETON : read)} />
      <rect x={6} y={31} width={15} height={2} rx={1} {...SKELETON} />
    </Page>
  )
  return failed ? <Marked glyph={page} mark={X} color="var(--negative)" /> : page
}

const McpResourceHero = ({ hero, accent }: Drawn<'mcp-resource'>) => {
  const { failed, took } = hero
  return (
    <Beside glyph={<ReadPage failed={failed} accent={accent} />}>
      <CodeTitle name={hero.name} />
      {failed ? (
        <Failure took={took} error={hero.error} />
      ) : (
        <Happened className="tabular-nums">{took ? t`Read in ${took}` : t`Read`}</Happened>
      )}
      <Assistant name={hero.client} />
    </Beside>
  )
}

// The menu of ready-made prompts over the field where a slash opened it, with the first one picked.
const PromptMenu = ({ accent }: { accent: string }) => (
  <svg {...svgProps(46, 38)}>
    <rect x={0.5} y={0.5} width={36} height={21} rx={3.5} {...OUTLINE} />
    <rect x={3} y={3} width={31} height={7.5} rx={2} style={{ fill: accent }} fillOpacity={0.18} />
    <rect x={6} y={5.75} width={17} height={2} rx={1} style={{ fill: accent }} />
    <rect x={6} y={14} width={21} height={2} rx={1} {...SKELETON} />
    <rect x={0.5} y={25.5} width={45} height={12} rx={3.5} {...OUTLINE} />
    <path d="M6 34.5 9 28.5" fill="none" style={{ stroke: accent }} strokeWidth={1.5} strokeLinecap="round" />
    <rect x={12} y={30.5} width={17} height={2} rx={1} fill="currentColor" fillOpacity={0.45} />
  </svg>
)

const McpPromptHero = ({ hero, accent }: Drawn<'mcp-prompt'>) => (
  <Beside glyph={<PromptMenu accent={accent} />}>
    <CodeTitle name={hero.name} mono />
    <Happened>{t`Picked as a prompt`}</Happened>
    <Assistant name={hero.client} />
  </Beside>
)

// The question on the person's screen: a field that waits for an answer, and a button for no and one for yes.
const Question = ({ accent }: { accent: string }) => (
  <svg {...svgProps(46, 40)}>
    <path
      d="M4.5.5h37a4 4 0 0 1 4 4v26a4 4 0 0 1-4 4H14l-5.5 5v-5h-4a4 4 0 0 1-4-4v-26a4 4 0 0 1 4-4Z"
      {...OUTLINE}
      strokeLinejoin="round"
    />
    <rect x={6} y={5.5} width={21} height={2} rx={1} fill="currentColor" fillOpacity={0.45} />
    <rect x={5.5} y={11.5} width={35} height={9} rx={2.5} fill="none" style={{ stroke: accent }} />
    <line x1={9.5} x2={9.5} y1={13.75} y2={18.25} style={{ stroke: accent }} strokeWidth={1.25} strokeLinecap="round" />
    <rect x={15.5} y={24.5} width={10} height={6} rx={2} {...OUTLINE} />
    <rect x={28.5} y={24.5} width={12} height={6} rx={2} style={{ fill: accent }} fillOpacity={0.85} />
  </svg>
)

const McpQuestionHero = ({ hero, accent }: Drawn<'mcp-question'>) => {
  const asked = t`Asked the person first`
  return (
    <Beside glyph={<Question accent={accent} />}>
      {hero.tool ? <CodeTitle name={hero.tool} mono /> : <Title>{asked}</Title>}
      {hero.tool && <Happened>{asked}</Happened>}
      <Assistant name={hero.client} />
    </Beside>
  )
}

// ── A kind by its family ────────────────────────────────────────────────────

// The icon a well-known event's card shows when the event didn't send what its own drawing needs.
const FAMILY_ICONS: Record<EventFamily, LucideIcon> = {
  ad: Megaphone,
  api: KeyRound,
  app: AppWindow,
  auth: LockKeyhole,
  billing: CreditCard,
  chat: MessageCircle,
  commerce: ShoppingCart,
  discovery: Search,
  error: TriangleAlert,
  file: FileText,
  form: ClipboardList,
  integration: Plug,
  invitation: UserPlus,
  mcp: Sparkle,
  media: Play,
  navigation: Compass,
  notification: Bell,
  social: Heart,
  support: LifeBuoy,
  workspace: Building2,
}

const FamilyHero = ({ hero, accent }: Drawn<'family'>) => (
  <Beside glyph={<IconTile icon={FAMILY_ICONS[hero.family]} color={accent} />}>
    <Title sent>{hero.name}</Title>
  </Beside>
)

// ── Hero ────────────────────────────────────────────────────────────────────

export const Hero = ({ hero, accent }: { hero: CardHero; accent: string }) => {
  switch (hero.type) {
    case 'page':
      return <PageHero hero={hero} accent={accent} />
    case 'screen':
      return <ScreenHero hero={hero} accent={accent} />
    case 'app-state':
      return <AppStateHero hero={hero} accent={accent} />
    case 'app':
      return <AppHero hero={hero} accent={accent} />
    case 'product':
      return <ProductHero hero={hero} accent={accent} />
    case 'cart-line':
      return <CartLineHero hero={hero} accent={accent} />
    case 'cart':
      return <CartHero hero={hero} accent={accent} />
    case 'step':
      return <StepHero hero={hero} accent={accent} />
    case 'receipt':
      return <ReceiptHero hero={hero} accent={accent} />
    case 'refund':
      return <RefundHero hero={hero} accent={accent} />
    case 'coupon':
      return <CouponHero hero={hero} accent={accent} />
    case 'list':
      return <ListHero hero={hero} accent={accent} />
    case 'search':
      return <SearchHero hero={hero} accent={accent} />
    case 'result':
      return <ResultHero hero={hero} accent={accent} />
    case 'recommendation':
      return <RecommendationHero hero={hero} accent={accent} />
    case 'filter':
      return <FilterHero hero={hero} accent={accent} />
    case 'sort':
      return <SortHero hero={hero} accent={accent} />
    case 'article':
      return <ArticleHero hero={hero} accent={accent} />
    case 'media':
      return <MediaHero hero={hero} accent={accent} />
    case 'depth':
      return <DepthHero hero={hero} accent={accent} />
    case 'click':
      return <ClickHero hero={hero} accent={accent} />
    case 'form':
      return <FormHero hero={hero} accent={accent} />
    case 'error':
      return <ErrorHero hero={hero} accent={accent} />
    case 'notification':
      return <NotificationHero hero={hero} accent={accent} />
    case 'nps':
      return <NpsHero hero={hero} accent={accent} />
    case 'feedback':
      return <FeedbackHero hero={hero} accent={accent} />
    case 'release':
      return <ReleaseHero hero={hero} accent={accent} />
    case 'billing':
      return <BillingHero hero={hero} accent={accent} />
    case 'message':
      return <MessageHero hero={hero} accent={accent} />
    case 'reaction':
      return <ReactionHero hero={hero} accent={accent} />
    case 'typing':
      return <TypingHero hero={hero} accent={accent} />
    case 'conversation':
      return <ConversationHero hero={hero} accent={accent} />
    case 'member':
      return <MemberHero hero={hero} accent={accent} />
    case 'call':
      return <CallHero hero={hero} accent={accent} />
    case 'blocked':
      return <BlockedHero hero={hero} accent={accent} />
    case 'recording':
      return <RecordingHero />
    case 'file':
      return <FileHero hero={hero} accent={accent} />
    case 'export':
      return <ExportHero hero={hero} accent={accent} />
    case 'account':
      return <AccountHero hero={hero} accent={accent} />
    case 'share':
      return <ShareHero hero={hero} accent={accent} />
    case 'workspace':
      return <WorkspaceHero hero={hero} accent={accent} />
    case 'invite':
      return <InviteHero hero={hero} accent={accent} />
    case 'integration':
      return <IntegrationHero hero={hero} accent={accent} />
    case 'api-key':
      return <ApiKeyHero hero={hero} accent={accent} />
    case 'mfa':
      return <MfaHero hero={hero} accent={accent} />
    case 'payment-method':
      return <PaymentMethodHero hero={hero} accent={accent} />
    case 'ticket':
      return <TicketHero hero={hero} accent={accent} />
    case 'support-chat':
      return <SupportChatHero hero={hero} accent={accent} />
    case 'survey':
      return <SurveyHero hero={hero} accent={accent} />
    case 'feature':
      return <FeatureHero hero={hero} accent={accent} />
    case 'ad-spend':
      return <AdSpendHero hero={hero} accent={accent} />
    case 'ad':
      return <AdHero hero={hero} accent={accent} />
    case 'mcp-tool':
      return <McpToolHero hero={hero} accent={accent} />
    case 'mcp-tools':
      return <McpToolsHero hero={hero} accent={accent} />
    case 'mcp-resource':
      return <McpResourceHero hero={hero} accent={accent} />
    case 'mcp-prompt':
      return <McpPromptHero hero={hero} accent={accent} />
    case 'mcp-question':
      return <McpQuestionHero hero={hero} accent={accent} />
    case 'family':
      return <FamilyHero hero={hero} accent={accent} />
    // JSX takes `undefined`, so a hero type with no case above would compile and draw an empty card. This fails the
    // type check instead, naming the type.
    default:
      hero satisfies never
      return null
  }
}
