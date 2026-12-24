import { TransNoContext, type TransProps } from '@lingui/react/server'
import { i18n } from './language'

const lingui = { i18n }

// Lingui fills in the values before it reads the tags, so it would take a project named `<b>EU</b>` for one.
const asText = (values: TransProps['values']) =>
  values &&
  Object.fromEntries(
    Object.entries(values).map(([name, value]) => [
      name,
      typeof value === 'string' && value.includes('<') ? <>{value}</> : value,
    ]),
  )

/** What the build turns `<Trans>` and `<Plural>` into (lingui.config.ts). Import those from `@lingui/react/macro`. */
export const Trans = (props: TransProps) => <TransNoContext {...props} values={asText(props.values)} lingui={lingui} />
