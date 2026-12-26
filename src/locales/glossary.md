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
| Overview | Обзор | |
| Live | Сейчас | the page |
| Insights | Аналитика | the page: «Открыть в Аналитике» |
| insight | отчёт | one chart with its query |
| Research | Исследования | the sidebar's group of Insights, Events, Profiles and Goals |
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

## Chinese

Simplified. A browser set to Traditional Chinese doesn't open the app in it by itself (`lib/language.ts`).

### Style

- Leave the pronoun out where the sentence reads well without it, else «你».
- A button is a short verb: 保存. Something under way is 正在 with «…»: 正在加载…. The name a screen reader gives a loading block is the same without «…»: 正在加载事件.
- An error starts with 无法: 无法加载图表. Try again, in a sentence, is 请重试. An empty state is 暂无…, and where nothing matches 没有找到… or 没有符合…的….
- Full-width punctuation, ，。：；？！（）, with no space beside it. A list is joined with 、. A full stop only where the English has one.
- “ ” around a name someone gave and around a button or page of the app: 删除“{name}”？ Straight quotes only around a key of a JSON file, as it is written there.
- A space between Chinese and a Latin word or a value that is one: API 密钥, {domain} 的账号. None beside a number, a date or a value in Chinese, since the browser writes its own without: 7天, {count}个事件, 12月20日.
- One «…», as in English. An en dash between the two ends of a range: {from} – {to}.
- How often stands after a bare number: 275/天. With a measure word it goes first: 每天5位. “5 or more” is 5个以上.
- A plural has only `other`, and any `=0` or `=1` the English has. The number takes a measure word: 个事件, 次会话, 位访客, 位用户, 名成员, 条备注, 张卡片. People are 人: 5人.
- An event is 个 as a thing on a list, and what someone did is 次: 3次浏览.

### Words

| English | Chinese | Note |
| --- | --- | --- |
| event | 事件 | |
| property | 属性 | |
| Overview | 概览 | |
| Live | 实时 | the page |
| Insights, insight | 分析 | the page, and one chart with its query |
| Research | 研究 | the sidebar's group of Insights, Events, Profiles and Goals |
| chart | 图表 | |
| dashboard | 看板 | |
| tile | 卡片 | |
| line, area, bar, pie | 折线图, 面积图, 柱状图, 饼图 | the charts |
| Profiles, profile | 用户档案 | 档案 where there is little room |
| Notes, note | 备注 | |
| Members, member | 成员 | |
| Viewer, Member, Admin | 查看者, 成员, 管理员 | the roles |
| Settings | 设置 | |
| Appearance | 外观 | |
| trends | 趋势 | |
| funnel | 漏斗 | |
| retention | 留存 | |
| cohort | 同期群 | |
| user flow, flow | 用户路径, 路径 | a transition in it is 流转 |
| ranking, Top K | 排行 | |
| breakdown | 细分 | |
| granularity | 粒度 | |
| time range, window, span | 时间范围 | one that is measured is 时段 |
| prior period | 上一周期 | |
| measure, metric, aggregation | 指标 | |
| total events, unique users | 事件总数, 独立用户 | the measures |
| average, sum, max, min | 平均值, 总和, 最大值, 最小值 | |
| conversion | 转化 | 转化率 beside a percentage |
| completed, drop-off | 完成, 流失 | in a funnel |
| session | 会话 | a visit. A signed-in session is 登录 |
| visitor | 访客 | |
| user | 用户 | |
| people | 人 | |
| trait | 属性 | what an app says about its user is 用户属性 |
| first seen, last seen | 首次访问, 最近访问 | of a person. An event or an address is 最近出现 |
| anonymous | 匿名 | |
| cookieless | 无 Cookie | |
| bot | 机器人 | |
| crawler | 爬虫 | it 抓取 a site, never 读取 |
| automated traffic | 自动化流量 | |
| AI | AI | |
| referrer | 引荐来源 | |
| source, medium, campaign | 来源, 媒介, 营销活动 | |
| channel | 渠道 | |
| pageviews, screen views | 浏览量 | after a number: 3次浏览 |
| screen | 屏幕 | of an app |
| landing page | 着陆页 | |
| entry, exit | 入口, 出口 | the pages a session starts and ends on |
| deep link | 深度链接 | |
| bounce rate | 跳出率 | |
| visit duration | 访问时长 | |
| country, region | 国家/地区, 省/州 | |
| top 10 | 前10 | |
| target line, target | 目标线, 目标值 | |
| goal | 转化目标 | what the team wants visitors to do. Never 目标 alone, which is a target |
| average per user | 人均次数 | the measure |
| rolling average | 移动平均 | |
| running total | 累计 | |
| usual, usually, unusual | 平常, 平常, 异常 | |
| surge | 激增 | a note about one is 流量激增备注 |
| next step | 下一步 | took one is 采取了下一步行动 |
| what worked, what went wrong | 哪些奏效了, 出了什么问题 | |
| not seen, not counted | 未检测到, 未统计 | |
| new content | 新内容 | |
| release, incident, experiment | 发布, 故障, 实验 | the kinds of note |
| share | 占比 | of a whole. The button is 分享 |
| organization, org | 组织 | leaving one is 退出组织 |
| workspace | 工作区 | |
| invite, invitation | 邀请 | |
| account | 账号 | |
| Sign in, Sign out, Sign up | 登录, 退出登录, 注册 | |
| API key | API 密钥 | |
| public key, private key | 公开密钥, 私有密钥 | |
| identity provider | 身份提供商 | |
| issuer, client secret | 颁发者, 客户端密钥 | |
| domain | 域名 | |
| auto-join, Require SSO | 自动加入, 强制使用 SSO | |
| plan | 套餐 | |
| free allowance | 免费额度 | |
| usage | 用量 | the Usage & billing tab is 用量与账单 |
| billing period | 计费周期 | |
| billing portal | 账单门户 | |
| tier | 阶梯 | |
| invoice, payment provider | 账单, 支付服务商 | |
| trial | 试用 | |
| theme | 主题 | |
| light, dark | 浅色, 深色 | |
| project default | 项目默认主题 | the theme |
| variant, version | 版本 | of a theme |
| contrast, colour vision | 对比度, 色觉 | |
| accent colour | 强调色 | |
| colourblind-safe | 色盲友好 | |
| tracking | 数据采集 | collecting events. The Tracking health tab is 数据采集状况. Consent to it is 跟踪 |
| Web, Script | Web, Script | the platforms an SDK is for |
| server | 服务器 | as a platform and in “server SDK” 服务端 |
| reporting timezone | 报告时区 | |
| email | 邮箱 | the label and an address. A message is 邮件 |
| link by email | 邮件链接 | |
| filter | 筛选, 筛选条件 | the verb, one of them |
| edits | 修改 | |
| Discard | 放弃 | |
| Undo, Redo | 撤销, 重做 | |
| Retry, Try again | 重试 | 请重试 in a sentence |
| Dismiss | 忽略 | |
| Copy | 复制 | |
| Duplicate | 创建副本 | |
| Revoke | 撤销 | an invite or a key |
| emoji | 表情符号 | |
| pending | 待接受, 待验证 | an invite, a domain |
| live demo | 在线演示 | |
| support | 客服 | the people |
| activity | 活跃情况 | the heading. One thing someone did is 活动 |
| conversation | 对话 | in a chat |
| pathname | 页面路径 | |
| big number | 指标卡 | the tile |
