# Words and style

Read this before translating anything. It keeps one word for one idea, whoever translates. When you settle on a word that isn't here and will come up again, add it.

## Every language

- Open the code around a text before translating it. The same English word can be a button, a column or part of a chart, and the language's `.po` names the file of each.
- Say what the English says, no more and no less. Shorter is better, since the room on screen was measured for English.
- Keep every `{value}` and every numbered tag. They may change places.
- A value can be a customer's word, a number or a date. It is dropped in as it is, so build the sentence so that it needs no ending.
- These stay in English: Pug, product and company names, SDK, SSO, DNS, CSP, MCP, KPI, URL, UTM, JSON, Markdown, code, and the names of keys such as Esc and Delete.
- No em dash.

## Russian

### Style

- Address the reader as «вы», in lower case. Leave the pronoun out where the sentence reads well without it.
- Always write ё.
- A button is an infinitive: Сохранить. Something under way is a verb in the first person plural with «…»: Загружаем…. The name a screen reader gives a loading block is a noun: Загрузка событий.
- An error starts with «Не удалось». An empty state says what isn't there: Заметок пока нет.
- What a visitor did has no gender: «Сообщение отправлено», never «Отправил сообщение».
- A name or value stays in the nominative. Put a noun before it (проект «{name}»), or put it after a colon (Участник удалён: {name}).
- A number in a plain text can't change the word beside it, so put the word first: Событий может быть не больше {max}. In a `plural`, write one, few, many and other. `other` is for fractions: 1,5 события.
- `one` also covers 21 and 31, so it always shows the number: `#`, or the value the English shows. For exactly one, use `=1`.
- «Ёлочки» for quotes. Straight quotes only around a key of a JSON file, as it is written there.
- An en dash between the two ends of a range, with spaces: {from} – {to}. It isn't used to join sentences: use a colon, a comma or two sentences.
- A no-break space (U+00A0) goes before a unit and before %: 5 мин, 12 %.
- A date with a year ends in «г.», so no full stop follows it.
- A decimal is written with a comma.

### Words

| English | Russian | Note |
| --- | --- | --- |
| event | событие | |
| property | свойство | |
| Pug's name for an event or a property | название, принятое в Pug | over a column «Название в Pug». The one that a site sends instead is «ваше название» |
| Overview | Обзор | |
| Live | Сейчас | the page |
| Insights | Аналитика | the page: «Открыть в Аналитике» |
| insight | отчёт | one chart with its query |
| dashboard | дашборд | |
| tile | виджет | |
| Profiles, profile | Профили, профиль | |
| Notes, note | Заметки, заметка | |
| Members, member | Участники, участник | |
| Viewer, Member, Admin | Наблюдатель, Участник, Администратор | the roles |
| Settings | Настройки | |
| Appearance | Оформление | |
| trends | тренды | |
| funnel | воронка | |
| retention | удержание | |
| cohort | когорта | |
| user flow, flow | пути пользователей, пути | |
| ranking, Top K | рейтинг | |
| breakdown | разбивка | |
| granularity | детализация | |
| time range, window, span | период | |
| prior period | предыдущий период | |
| measure, metric, aggregation | показатель | |
| conversion | конверсия | |
| session | сессия | a visit. A signed-in session is «сеанс» |
| visitor | посетитель | |
| user | пользователь | |
| people | люди | after a number: 5 человек |
| anonymous | аноним | |
| cookieless | без cookie | |
| bot | бот | |
| crawler | краулер | |
| automated traffic | автоматический трафик | |
| AI | ИИ | ИИ-ассистент, ИИ-краулер |
| referrer | реферер | |
| source, medium, campaign | источник, канал, кампания | what comes from a source comes «из»: из поиска, из соцсетей |
| channel | группа каналов | so that «канал» stays free for the medium |
| pageviews, screen views | просмотры | |
| bounce rate | показатель отказов | on a narrow tile «Отказы» |
| visit duration | длительность визита | on a narrow tile «Длительность» |
| top 10 | топ-10 | with a hyphen |
| target line, target | целевая линия, целевое значение | never «цель», which is a goal |
| rolling average | скользящее среднее | |
| running total | нарастающий итог | |
| usual | обычно | |
| goal | цель | what the team wants visitors to do |
| surge | всплеск | |
| next step | следующий шаг | |
| new content | новый контент | |
| share | доля | of a whole. The button is «Поделиться» |
| organization, org | организация | |
| workspace | рабочее пространство | |
| invite | приглашение | |
| API key | API-ключ | |
| public key, private key | публичный ключ, приватный ключ | |
| identity provider | поставщик удостоверений | |
| plan | тариф | the Usage & billing tab is «Тариф и оплата» |
| free allowance | бесплатный лимит | |
| usage | использование | |
| billing period | расчётный период | |
| billing portal | платёжный портал | |
| trial | пробный период | |
| theme | тема | |
| light, dark | светлая, тёмная | a theme. A mode is светлый, тёмный |
| project default | тема проекта по умолчанию | the theme |
| colourblind-safe | для дальтоников | |
| tracking | сбор данных | collecting events, and the Tracking health tab. Consent to it is «отслеживание» |
| email | эл. почта | the label. An address is «адрес почты», a message is «письмо» |
| link by email | ссылка из письма | |
| edits | правки | |
| Discard | Сбросить | |
| Undo, Redo | Отменить, Вернуть | |
| Retry | Повторить | |
| Try again | Попробовать ещё раз | «Попробуйте ещё раз» in a sentence |
| Dismiss | Скрыть | |
| Duplicate | Создать копию | |
| Revoke | Отозвать | |
