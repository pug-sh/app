/**
 * A tile's outline and ground. In a theme whose tiles are cards, its card colour and a soft shadow take the outline's
 * place, and the card stands in for the page inside it: a sticky head, the halo around a chart's dot and an exported
 * picture all draw on `--background`.
 */
export const TILE_SURFACE =
  'border border-border bg-background dark:border-foreground/15 card-tiles:border-transparent card-tiles:shadow-[0_1px_2px_rgb(0_0_0/6%),0_4px_14px_rgb(0_0_0/5%)] card-tiles:[--background:var(--card)] card-tiles:[--chart-background:var(--card)]'
