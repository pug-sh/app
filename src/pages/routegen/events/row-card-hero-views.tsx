import {
  ArrowDownWideNarrow,
  ArrowRight,
  ArrowUpDown,
  ArrowUpNarrowWide,
  Check,
  CreditCard,
  Download,
  Heart,
  ListFilter,
  MousePointer2,
  RefreshCw,
  Search,
  ShoppingCart,
  Undo2,
} from 'lucide-react'
import { Fragment, type ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import type { CardHero, Tone } from './row-card-heroes'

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

const ordinal = (n: number) => {
  const tens = n % 100
  if (tens >= 11 && tens <= 13) return `${n}th`
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

// ── Type ────────────────────────────────────────────────────────────────────

const Title = ({ children, className }: { children: ReactNode; className?: string }) => (
  <span className={cn('line-clamp-2 text-sm text-foreground [overflow-wrap:anywhere]', className)}>{children}</span>
)

const Note = ({ children, className }: { children: ReactNode; className?: string }) => (
  <span className={cn('truncate text-xs text-muted-foreground', className)}>{children}</span>
)

const Code = ({ children, className }: { children: ReactNode; className?: string }) => (
  <span className={cn('truncate font-mono text-xs text-muted-foreground', className)}>{children}</span>
)

const Figure = ({ children, className }: { children: ReactNode; className?: string }) => (
  <span className={cn('text-base leading-snug text-foreground tabular-nums', className)}>{children}</span>
)

// A drawing beside the words about it.
const Beside = ({ glyph, children }: { glyph: ReactNode; children: ReactNode }) => (
  <div className="flex items-center gap-3">
    {glyph}
    <div className="flex min-w-0 flex-col gap-0.5">{children}</div>
  </div>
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

// ── Pages and screens ───────────────────────────────────────────────────────

// An address is one long word to the line breaker, which then cuts it anywhere it runs out of room. Offering a break
// after each slash and separator wraps it between its parts instead; a part longer than the line still breaks inside.
const breakable = (text: string) => {
  let offset = 0
  return text.split(/(?<=[/?&])/).map(part => {
    const at = offset
    offset += part.length
    return (
      <Fragment key={at}>
        {at > 0 && <wbr />}
        {part}
      </Fragment>
    )
  })
}

// The page an event happened on, as a browser shows it: the title, then the address bar, host first.
const PageHero = ({ hero }: Drawn<'page'>) => (
  <div className="flex flex-col gap-2">
    {hero.title && <Title>{hero.title}</Title>}
    {(hero.host || hero.path) && (
      <div className="rounded-md bg-muted/70 px-2 py-1 text-xs">
        <span className="line-clamp-2 [overflow-wrap:anywhere]">
          {hero.host && <span className="text-foreground">{hero.host}</span>}
          {hero.path && <span className="text-muted-foreground">{breakable(hero.path)}</span>}
        </span>
      </div>
    )}
  </div>
)

const Phone = ({ accent }: { accent: string }) => (
  <svg {...svgProps(26, 44)}>
    <rect x={0.5} y={0.5} width={25} height={43} rx={5} {...OUTLINE} />
    <rect x={10} y={3} width={6} height={1.5} rx={0.75} {...SKELETON} />
    <rect x={3.5} y={7.5} width={19} height={6} rx={1.5} style={{ fill: accent }} fillOpacity={0.3} />
    {[14, 17, 11, 15].map((width, i) => (
      <rect key={width} x={3.5} y={17 + i * 4.5} width={width} height={2} rx={1} {...SKELETON} />
    ))}
    <rect x={9} y={39.5} width={8} height={1.5} rx={0.75} {...SKELETON} />
  </svg>
)

const ScreenHero = ({ hero, accent }: Drawn<'screen'>) => (
  <Beside glyph={<Phone accent={accent} />}>
    <Title>{hero.name}</Title>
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
        {hero.saved === 'added' ? 'Saved to the wishlist' : 'Taken off the wishlist'}
      </span>
    )}
    {(hero.name || hero.id || hero.detail) && (
      <div className="flex flex-col gap-0.5">
        {hero.name && <Title>{hero.name}</Title>}
        {hero.id && <span className="truncate font-mono text-sm text-foreground">{hero.id}</span>}
        {hero.detail && <Note>{hero.detail}</Note>}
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
    {hero.name && <Title className="line-clamp-1">{hero.name}</Title>}
    {hero.detail && <Note>{hero.detail}</Note>}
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

const CartHero = ({ hero, accent }: Drawn<'cart'>) => {
  const where = hero.stage === 'cart' ? 'in the cart' : 'at checkout'
  return (
    <Beside glyph={<Cart items={hero.items} accent={accent} />}>
      {hero.total && <Figure>{hero.total}</Figure>}
      <Note>
        {hero.items === undefined
          ? where.charAt(0).toUpperCase() + where.slice(1)
          : `${plural(hero.items, 'item', 'items')} ${where}`}
      </Note>
    </Beside>
  )
}

// The steps done so far, this one ticked, and a dashed line on to whatever comes next. The schema doesn't say how
// many steps a checkout has, so none are drawn ahead.
const MAX_STEP_DOTS = 6

const StepHero = ({ hero, accent }: Drawn<'step'>) => {
  const drawn = hero.index === undefined ? 1 : Math.min(hero.index + 1, MAX_STEP_DOTS)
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
        {hero.step && <Title>{hero.step}</Title>}
        {hero.index !== undefined && <Note>Step {hero.index + 1} done</Note>}
      </div>
    </div>
  )
}

// A purchase as its receipt: the line bought, a tear, the total, then how it was paid and the order it made.
const ReceiptHero = ({ hero }: Drawn<'receipt'>) => (
  <div className="flex min-w-[13rem] flex-col gap-2 text-xs">
    {(hero.item || hero.detail) && (
      <div className="flex flex-col gap-0.5">
        {hero.item && (
          <div className="flex items-baseline gap-3">
            <Title className="min-w-0 flex-1">{hero.item}</Title>
            {hero.quantity !== undefined && (
              <span className="shrink-0 text-muted-foreground tabular-nums">×{hero.quantity}</span>
            )}
          </div>
        )}
        {hero.detail && <Note>{hero.detail}</Note>}
      </div>
    )}
    <div className="flex items-baseline justify-between gap-3 border-t border-dashed border-muted-foreground/40 pt-2">
      <span className="text-muted-foreground">Total</span>
      <Figure>{hero.total}</Figure>
    </div>
    {(hero.payment || hero.order) && (
      <div className="flex items-center gap-3 text-muted-foreground">
        {hero.payment && (
          <span className="flex min-w-0 items-center gap-1.5">
            <CreditCard aria-hidden className="size-3.5 shrink-0" />
            <span className="truncate">{hero.payment}</span>
          </span>
        )}
        {hero.order && <Code className="ml-auto">{hero.order}</Code>}
      </div>
    )}
  </div>
)

const RefundHero = ({ hero }: Drawn<'refund'>) => (
  <Beside
    glyph={
      <span
        className="flex size-9 shrink-0 items-center justify-center rounded-full"
        style={{ background: tint('var(--negative)', 12) }}
      >
        <Undo2 aria-hidden className="size-4 text-negative" />
      </span>
    }
  >
    <Figure className="text-negative">
      {MINUS}
      {hero.total}
    </Figure>
    {hero.reason && <Note className="text-foreground">{hero.reason}</Note>}
    {hero.order && <Code>{hero.order}</Code>}
  </Beside>
)

// A coupon as its ticket: what it took off on the stub, the code past the perforation.
const CouponHero = ({ hero, accent }: Drawn<'coupon'>) => {
  const edge = hero.removed ? 'var(--muted-foreground)' : accent
  return (
    <div className="flex flex-col gap-1.5">
      <div
        className={cn('flex items-stretch self-start rounded-md border border-dashed', hero.removed && 'opacity-60')}
        style={{ borderColor: edge }}
      >
        {hero.off && (
          <span
            className="flex items-center rounded-l-[5px] px-2.5 py-1.5 text-sm text-foreground tabular-nums"
            style={{ background: tint(accent, 16) }}
          >
            {hero.off} off
          </span>
        )}
        {hero.code && (
          <span
            className={cn(
              'flex items-center border-dashed px-2.5 py-1.5 font-mono text-sm text-foreground',
              hero.off && 'border-l',
              hero.removed && 'line-through',
            )}
            style={{ borderColor: edge }}
          >
            {hero.code}
          </span>
        )}
      </div>
      {hero.removed && <Note>{hero.reason ? `Removed: ${hero.reason}` : 'Removed'}</Note>}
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
    {hero.name && <Title>{hero.name}</Title>}
    {(hero.items !== undefined || hero.detail) && (
      <Note>
        {[hero.items !== undefined && plural(hero.items, 'product', 'products'), hero.detail]
          .filter(Boolean)
          .join(' · ')}
      </Note>
    )}
  </Beside>
)

// ── Finding things ──────────────────────────────────────────────────────────

const SearchBox = ({ query }: { query: string }) => (
  <div className="flex min-w-[13rem] items-center gap-2 rounded-lg border border-border bg-background px-2.5 py-1.5">
    <Search aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
    <Title className="min-w-0">{query}</Title>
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
              <span className="truncate font-mono text-foreground">{hero.item ?? 'Picked'}</span>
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
        {hero.item && <span className="truncate font-mono text-sm text-foreground">{hero.item}</span>}
        {(hero.index !== undefined || hero.source) && (
          <Note>
            {[hero.index !== undefined && `${ordinal(hero.index + 1)} recommendation`, hero.source]
              .filter(Boolean)
              .join(' · ')}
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
    <span className="shrink-0 text-muted-foreground">{hero.key}</span>
    {hero.value && (
      <>
        <span className="shrink-0 text-muted-foreground">=</span>
        <span className="truncate text-foreground">{hero.value}</span>
      </>
    )}
  </ControlChip>
)

const SORT_ICONS = { asc: ArrowUpNarrowWide, desc: ArrowDownWideNarrow }

const SortHero = ({ hero, accent }: Drawn<'sort'>) => (
  <div className="flex flex-col gap-1.5">
    <ControlChip icon={hero.direction ? SORT_ICONS[hero.direction] : ArrowUpDown} accent={accent}>
      <span className="shrink-0 text-muted-foreground">Sort by</span>
      <span className="truncate text-foreground">{hero.key}</span>
    </ControlChip>
    {hero.direction && <Note>{hero.direction === 'asc' ? 'Ascending' : 'Descending'}</Note>}
  </div>
)

const Doc = ({ accent }: { accent: string }) => (
  <svg {...svgProps(30, 38)}>
    <path d="M.5 3.5a3 3 0 0 1 3-3h15l11 11v23a3 3 0 0 1-3 3h-23a3 3 0 0 1-3-3Z" {...OUTLINE} />
    <path d="M18.5.5v8a3 3 0 0 0 3 3h8" {...OUTLINE} />
    <rect x={5} y={15} width={14} height={2.5} rx={1.25} style={{ fill: accent }} fillOpacity={0.6} />
    {[20, 16, 19].map((width, i) => (
      <rect key={width} x={5} y={21 + i * 4.5} width={width} height={2} rx={1} {...SKELETON} />
    ))}
  </svg>
)

const ArticleHero = ({ hero, accent }: Drawn<'article'>) => (
  <Beside glyph={<Doc accent={accent} />}>
    <Title className="line-clamp-3">{hero.title}</Title>
    {hero.detail && <Note>{hero.detail}</Note>}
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

const mediaLine = (hero: HeroOf<'media'>) => {
  switch (hero.action) {
    case 'start':
      return 'Started playing'
    case 'play':
      return hero.at ? `Playing from ${hero.at}` : 'Playing'
    case 'pause':
      return hero.at ? `Paused at ${hero.at}` : 'Paused'
    case 'seek':
      if (!hero.at) return 'Moved through it'
      return hero.forward ? `Skipped ahead to ${hero.at}` : `Went back to ${hero.at}`
    case 'end':
      return hero.medium === 'video' ? 'Watched to the end' : 'Listened to the end'
  }
}

const MediaHero = ({ hero, accent }: Drawn<'media'>) => (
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
    {hero.from && <Note className="tabular-nums">from {hero.from}</Note>}
    {hero.id && <Code>{hero.id}</Code>}
  </Beside>
)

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

const DepthHero = ({ hero, accent }: Drawn<'depth'>) => (
  <Beside glyph={<PageDepth percent={hero.percent} accent={accent} />}>
    <Figure>{hero.percent}%</Figure>
    <Note>down the page</Note>
    {hero.pixels && <Note className="tabular-nums">{hero.pixels} from the top</Note>}
  </Beside>
)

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
        <span className="truncate">{hero.text}</span>
      </span>
    )}
    {hero.selector && <Code>{hero.selector}</Code>}
    {hero.variant === 'rage' && hero.count !== undefined && (
      <Note className="tabular-nums">{plural(hero.count, 'click', 'clicks')} in a row</Note>
    )}
    {hero.variant === 'dead' && <Note>Nothing happened</Note>}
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
    <Title>{hero.name}</Title>
    <Note>{hero.stage === 'start' ? 'Started filling it in' : 'Submitted'}</Note>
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
        <span className={cn('font-medium', TONE_TEXT[hero.tone])}>{hero.label}</span>
        {hero.handled !== undefined && (
          <Badge variant="outline" className="text-muted-foreground">
            {hero.handled ? 'Caught' : 'Uncaught'}
          </Badge>
        )}
      </div>
      {hero.code && <span className="truncate font-mono text-sm text-foreground">{hero.code}</span>}
      {hero.message && (
        <span className="line-clamp-3 text-xs text-foreground [overflow-wrap:anywhere]">{hero.message}</span>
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

const NOTIFICATION_LINES = { received: 'Received', clicked: 'Opened', dismissed: 'Dismissed' }

const NotificationHero = ({ hero, accent }: Drawn<'notification'>) => (
  <Beside glyph={<Banner state={hero.state} accent={accent} />}>
    <Title>{hero.channel ?? 'Notification'}</Title>
    <Note>{NOTIFICATION_LINES[hero.state]}</Note>
    {hero.campaign && <Code>{hero.campaign}</Code>}
  </Beside>
)

// NPS reads 0 to 6 as detractors, 7 and 8 as passives, 9 and 10 as promoters.
const npsBand = (score: number) => {
  if (score <= 6) return { label: 'Detractor', text: 'text-negative', color: 'var(--negative)' }
  if (score <= 8) return { label: 'Passive', text: 'text-caution', color: 'var(--caution)' }
  return { label: 'Promoter', text: 'text-positive', color: 'var(--positive)' }
}

// The whole 0 to 10 scale, washed in its bands, with the score given ringed.
const NpsHero = ({ hero }: Drawn<'nps'>) => {
  const band = npsBand(hero.score)
  return (
    <div className="flex min-w-[15rem] flex-col gap-2">
      <div className="flex gap-0.5" role="img" aria-label={`Scored ${hero.score} out of 10`}>
        {Array.from({ length: 11 }, (_, n) => {
          const chosen = n === hero.score
          const color = npsBand(n).color
          return (
            <span
              key={n}
              className={cn(
                'flex h-6 min-w-0 flex-1 items-center justify-center rounded-[4px] text-xs tabular-nums',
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
      {hero.comment && <span className="line-clamp-3 text-xs text-foreground">“{hero.comment}”</span>}
    </div>
  )
}

// Feedback in the speech bubble it was written in.
const FeedbackHero = ({ hero }: Drawn<'feedback'>) => (
  <div className="flex flex-col gap-1.5">
    <div className="self-start rounded-xl rounded-bl-sm bg-muted px-3 py-2">
      <span className="line-clamp-4 text-sm text-foreground [overflow-wrap:anywhere]">{hero.comment}</span>
    </div>
    {hero.detail && <Note>{hero.detail}</Note>}
  </div>
)

// ── Apps and billing ────────────────────────────────────────────────────────

const ReleaseHero = ({ hero, accent }: Drawn<'release'>) => {
  const Icon = hero.previous ? RefreshCw : Download
  return (
    <Beside
      glyph={
        <span
          className="flex size-9 shrink-0 items-center justify-center rounded-[10px]"
          style={{ background: tint(accent, 16) }}
        >
          <Icon aria-hidden className="size-4" style={{ color: accent }} />
        </span>
      }
    >
      {hero.previous ? (
        <span className="flex items-center gap-1.5 text-sm tabular-nums">
          <span className="text-muted-foreground">{hero.previous}</span>
          <ArrowRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="text-foreground">{hero.version ?? 'new'}</span>
        </span>
      ) : (
        <Title className="tabular-nums">Version {hero.version}</Title>
      )}
      <Note>{hero.source ? `From ${hero.source}` : hero.previous ? 'Updated' : 'Installed'}</Note>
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
    {hero.previous ? (
      <span className="flex items-center gap-1.5 text-sm">
        <span className="truncate text-muted-foreground">{hero.previous}</span>
        <ArrowRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="truncate text-foreground">{hero.plan}</span>
      </span>
    ) : (
      hero.plan && <Title>{hero.plan}</Title>
    )}
    {hero.money &&
      (hero.plan ? <Note className="text-foreground tabular-nums">{hero.money}</Note> : <Figure>{hero.money}</Figure>)}
    <Note className={TONE_TEXT[hero.tone]}>{hero.reason ? `${hero.state}: ${hero.reason}` : hero.state}</Note>
  </Beside>
)

// ── Hero ────────────────────────────────────────────────────────────────────

export const Hero = ({ hero, accent }: { hero: CardHero; accent: string }) => {
  switch (hero.type) {
    case 'page':
      return <PageHero hero={hero} accent={accent} />
    case 'screen':
      return <ScreenHero hero={hero} accent={accent} />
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
  }
}
