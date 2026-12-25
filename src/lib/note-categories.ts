import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import { type Annotation, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import type { GroupName } from '@/theme/tokens'
import { getGroupColor } from './event-colors'
import { i18n } from './language'
import { twemojiStem } from './twemoji'
import { TWEMOJI_STEMS } from './twemoji-manifest'

export interface NoteCategory {
  category: Category
  label: MessageDescriptor
  // Where its color comes from, so that it follows the theme. These eight stay apart on every canvas Pug draws.
  group: GroupName
  // What to suggest for its notes. One without an emoji of its own draws the first.
  emoji: readonly string[]
}

// Emoji are written as escapes so the file stays ASCII.
export const NOTE_CATEGORIES: readonly NoteCategory[] = [
  {
    category: Category.RELEASE,
    label: msg`Release`,
    group: 'navigation',
    // Rocket, package, label, sparkles, party popper, hammer and wrench.
    emoji: ['\u{1f680}', '\u{1f4e6}', '\u{1f3f7}\u{fe0f}', '\u{2728}', '\u{1f389}', '\u{1f6e0}\u{fe0f}'],
  },
  {
    category: Category.CAMPAIGN,
    label: msg`Campaign`,
    group: 'integrations',
    // Megaphone, e-mail, love letter, direct hit, shopping bags, loudspeaker.
    emoji: ['\u{1f4e3}', '\u{1f4e7}', '\u{1f48c}', '\u{1f3af}', '\u{1f6cd}\u{fe0f}', '\u{1f4e2}'],
  },
  {
    category: Category.INCIDENT,
    label: msg`Incident`,
    group: 'failure',
    // Fire, police car light, collision, bug, stop sign, check mark.
    emoji: ['\u{1f525}', '\u{1f6a8}', '\u{1f4a5}', '\u{1f41b}', '\u{1f6d1}', '\u{2705}'],
  },
  {
    category: Category.EXPERIMENT,
    label: msg`Experiment`,
    group: 'discovery',
    // Test tube, microscope, alembic, die, bar chart, brain.
    emoji: ['\u{1f9ea}', '\u{1f52c}', '\u{2697}\u{fe0f}', '\u{1f3b2}', '\u{1f4ca}', '\u{1f9e0}'],
  },
  {
    category: Category.TRAFFIC,
    label: msg`Traffic`,
    group: 'billing',
    // Chart increasing, chart decreasing, robot, NEW button, globe, link.
    emoji: ['\u{1f4c8}', '\u{1f4c9}', '\u{1f916}', '\u{1f195}', '\u{1f310}', '\u{1f517}'],
  },
  {
    category: Category.DATA,
    label: msg`Data`,
    group: 'interaction',
    // Warning, file cabinet, abacus, magnifying glass, broom, construction.
    emoji: ['\u{26a0}\u{fe0f}', '\u{1f5c4}\u{fe0f}', '\u{1f9ee}', '\u{1f50d}', '\u{1f9f9}', '\u{1f6a7}'],
  },
  {
    category: Category.AUDIENCE,
    label: msg`Audience`,
    group: 'commerce',
    // Silhouettes, silhouette, family, globe with Africa, mobile phone, laptop.
    emoji: ['\u{1f465}', '\u{1f464}', '\u{1f46a}', '\u{1f30d}', '\u{1f4f1}', '\u{1f4bb}'],
  },
  {
    category: Category.OTHER,
    label: msg`Other`,
    group: 'files',
    // Pushpin, memo, light bulb, star, calendar, chequered flag.
    emoji: ['\u{1f4cc}', '\u{1f4dd}', '\u{1f4a1}', '\u{2b50}', '\u{1f4c5}', '\u{1f3c1}'],
  },
]

const known = (category: Category) => NOTE_CATEGORIES.find(each => each.category === category)

// Other, for a note without a category and for one newer than this build.
const categoryOf = (category: Category) => known(category) ?? NOTE_CATEGORIES[NOTE_CATEGORIES.length - 1]

// Undefined for those two, which have no name to give.
export const categoryLabel = (category: Category) => {
  const label = known(category)?.label
  return label && i18n._(label)
}

export const suggestedEmoji = (category: Category) => categoryOf(category).emoji

// Whether a note draws its category's own emoji, left to it or picked. The same emoji can be spelled in two ways.
export const hasDefaultEmoji = ({ emoji, category }: Pick<Annotation, 'emoji' | 'category'>) =>
  !emoji || twemojiStem(emoji) === twemojiStem(suggestedEmoji(category)[0])

// A robot.
const BURST_EMOJI = '\u{1f916}'

// What a note draws: its own emoji, or its category's. The server learns of a new Twemoji release first, so a note can
// hold one this build has no file for.
export const noteEmoji = ({ emoji, category, origin }: Pick<Annotation, 'emoji' | 'category' | 'origin'>) => {
  if (emoji && TWEMOJI_STEMS.has(twemojiStem(emoji))) return emoji
  return origin === Origin.BURST ? BURST_EMOJI : categoryOf(category).emoji[0]
}

// In the active theme's palette, so whatever draws it also reads themeRevisionAtom.
export const categoryColor = (category: Category) => getGroupColor(categoryOf(category).group)
