# Words and style

Read this before translating anything. It keeps one word for one idea, whoever translates. When you settle on a word that isn't here and will come up again, add it.

## Every language

- Open the code around a text before translating it. The same English word can be a button, a column or part of a chart, and the language's `.po` names the file of each.
- Say what the English says, no more and no less. Shorter is better, since the room on screen was measured for English.
- Keep every `{value}` and every numbered tag. They may change places.
- A value can be a customer's word, a number or a date. It is dropped in as it is, so build the sentence so that it needs no ending.
- These stay in English: Pug, product and company names, SDK, SSO, DNS, CSP, MCP, KPI, URL, UTM, JSON, Markdown, code, and the names of keys such as Esc and Delete.
- No em dash.

## Spanish

One Spanish for Spain and Latin America, so take the word that both understand. Numbers and dates are written as in Spain, which is what the browser does for `es`.

### Style

- Address the reader as “tú”, and leave the pronoun out. Neither vosotros nor voseo.
- A button is an infinitive: Guardar. A step to take, in a sentence, is an imperative: Elige un período. Something under way is a gerund with “…”: Cargando…. The name a screen reader gives a loading block is the same without “…”: Cargando eventos.
- An error starts with “No se pudo” or “No se pudieron”. An empty state says what isn't there: Aún no hay notas. What hasn't happened yet is “aún no se ha” and a participle.
- No word tells the gender of the reader or of a visitor: “Sesión iniciada como {account}”, never “conectado”.
- A name or value is dropped in as it is, so nothing beside it may agree with it. Put a noun before it (el panel “{name}”), or put it after a colon (Tema instalado: {name}).
- In a `plural`, write one, many and other. `one` is exactly 1, but every form still has to show the same number and values. `many` is a whole number of millions, and takes “de”: 1.000.000 de eventos.
- Only the first word of a title takes a capital: Analítica de tráfico. Months and weekdays take none.
- A question or an exclamation opens as well as closes: ¿Eliminar el panel?
- “ ” for quotes. Straight quotes only around a key of a JSON file, as it is written there.
- An hour is dropped in too, so no “las” before it, which is wrong from 01:00 to 01:59: 00:00 – {end}, {clock} aprox.
- “At most 5” is “5 como máximo”. “3 others” is “3 más”, since “otros” can't follow a number.
- An en dash between the two ends of a range, with spaces: {from} – {to}. It isn't used to join sentences: use a colon, a comma or two sentences.
- A no-break space (U+00A0) goes before a unit and before %: 5 min, 12 %.
- A decimal is written with a comma, and a dot marks thousands from five digits on: 1500, 15.000.
- “Solo” and “este” take no accent. “Período” does.

### Words

| English | Spanish | Note |
| --- | --- | --- |
| event | evento | |
| standard event | evento estándar | one whose name and properties Pug knows beforehand |
| come in | llegar | what an event does |
| none yet | aún ninguno | beside the name of an event that hasn't come in |
| active event, passive event | evento activo, evento pasivo | a passive one came in without the person. The chip over the profiles says “último evento”, since “última visita: Pasivo” would contradict itself |
| saved event | evento guardado | one name for several events, or for one under some conditions |
| property | propiedad | |
| Pug's name for an event or a property | nombre que usa Pug | “Nombre en Pug” over a column. The one that a site sends instead is “Nombre enviado” there, and “el otro nombre” in a sentence |
| Overview | Resumen | |
| Live | Tiempo real | the page |
| Insights, insight | Análisis, análisis | the page, and one chart with its query |
| Research | Explorar | the sidebar's group that starts with Insights. “Investigación” sounds like the police or a laboratory |
| traffic analytics, product analytics | Analítica de tráfico, Analítica de producto | |
| chart | gráfico | |
| dashboard | panel | |
| tile | bloque | |
| line, area, bar, pie | líneas, áreas, barras, circular | the charts |
| Profiles, profile | Perfiles, perfil | |
| Notes, note | Notas, nota | |
| Members, member | Miembros, miembro | |
| Viewer, Member, Admin | Lector, Miembro, Administrador | the roles |
| role | rol | |
| Settings | Configuración | |
| Appearance | Apariencia | |
| trends | tendencias | |
| funnel | embudo | |
| sunburst | proyección solar | the chart, as Excel calls it |
| retention | retención | |
| cohort | cohorte | feminine |
| user flow, flow | flujo de usuarios, flujo | |
| New and lost | Altas y bajas | the chart of who is new, comes back, stays or is lost in each day, week or month |
| new, back after a break, stayed, lost | nuevas, de vuelta tras una pausa, se quedaron, bajas | its groups. They agree with “personas” |
| How often | Frecuencia | the chart of how many times each person did an event |
| Weekday and hour | Día de la semana y hora | the view of trends |
| busiest, quietest | mayor actividad, menor actividad | the hours of a week, before one of them: “busiest Sunday, 01:00 (199)” |
| ranking, Top K | ranking | |
| came back | volvieron | what retention measures by itself |
| came back on or after, that day or later | volvieron en esa fecha o después, ese día o después | |
| first time ever, first time in these dates | primera vez de todas, primera vez en estas fechas | when somebody starts in a retention |
| 24-hour days, day ranges | días de 24 horas, intervalos de días | the columns of a retention. Between day numbers the dash has no spaces: Días 1–3 |
| sum per person, times per person, share of people so far | suma por persona, veces por persona, porcentaje acumulado de personas | its other measures |
| number of people | número de personas | its unique users in total. “Personas únicas” are exceptional people |
| lifetime value | valor del cliente (LTV) | retention when it adds up what people pay |
| return on ad spend | retorno de la inversión publicitaria (ROAS) | as the ad platforms call it |
| ad spend, spend | gasto publicitario, gasto | what the ads cost |
| divided by, the event you divide by | divisor, evento divisor | a sum in a retention. “Elige entre…” would read as choose between. The row's name has 64px |
| amount, refund | importe, reembolso | |
| breakdown, break down by | desglose, desglosar por | |
| granularity | granularidad | |
| time range, window, span | período | |
| all time | desde el principio | “todo el período” reads as all of the one picked |
| prior period | período anterior | |
| measure, metric, aggregation | métrica | |
| total events, unique users | total de eventos, usuarios únicos | the measures |
| average, sum, max, min | promedio, suma, máximo, mínimo | |
| median, percentile, standard deviation | mediana, percentil, desviación estándar | percentil 90, without an ordinal |
| average without extremes, most common value, different values | promedio sin extremos, valor más frecuente, valores distintos | “valores distintos en” a property, since “distintos de” is other than |
| conversion | conversión | “tasa de conversión” in a sentence |
| conversion window | período de conversión | how long people have to get through a funnel. The length itself is “plazo de 7 días” |
| over time | a lo largo del tiempo | a funnel's rate as a line |
| final | con datos definitivos | a day whose number can't rise any more |
| completed, drop-off | completaron, abandono | in a funnel |
| churn | bajas | |
| step | paso | of a funnel or a flow. A next step is “siguiente paso” |
| session | sesión | a visit |
| replay | grabación | a recorded visit that can be played, which is “reproducir” |
| rage click, dead click | clic de rabia, clic sin efecto | many fast clicks in one spot, and one that changed nothing |
| visitor | visitante | |
| user | usuario | |
| active users | usuarios activos | “activos por hora” on a tile |
| people | personas | |
| trait | atributo | what an app says about its user |
| first seen, last seen | primera visita, última visita | of a person. An event or an address is “última vez” |
| anonymous | anónimo | |
| OS | SO | |
| cookieless | sin cookies | |
| bot | bot | |
| crawler | rastreador | it “rastrea” a site. Consent to tracking is “seguimiento” |
| request | solicitud | |
| automated traffic | tráfico automatizado | |
| AI | IA | asistente de IA, rastreador de IA |
| AI answers, AI training, SEO tools | Respuestas IA, Entrenamiento IA, SEO | what a crawler is for, where there is little room |
| tool, prompt | herramienta, prompt | what an MCP server offers an assistant |
| visits from AI | visitas vía IA | |
| referrer | referente | |
| source, medium, campaign | fuente, medio, campaña | |
| channel | canal | |
| pageviews, screen views | páginas vistas, pantallas vistas | “vistas” where there is little room |
| screen | pantalla | |
| journey, timeline | recorrido, cronología | |
| landing page | página de destino | |
| entry, exit | entrada, salida | the pages a session starts and ends on |
| bounce rate | tasa de rebote | |
| scroll depth | desplazamiento | |
| visit duration | tiempo de visita | |
| pages / session, screens / session | páginas/sesión, pantallas/sesión | |
| goal | objetivo | what the team wants visitors to do |
| target line, target | línea de meta, meta | |
| analysis | cálculos | the chart options, since “análisis” is an insight |
| rolling average | promedio móvil | |
| running total | total acumulado | |
| trend line, trend | línea de tendencia, tendencia | the straight line through a chart, and how fast it grows |
| usual, usually, unusual | habitual, normalmente, fuera de lo habitual | more or fewer than usual is “más” or “menos de lo habitual” |
| usual range | rango habitual | the band behind a line. A number in it is “dentro de lo habitual” |
| not seen, not counted | no detectado, no contado | |
| still counting | sigue contando | an hour, a day or a funnel whose number can still rise. Up to when one was counted is “contado hasta” |
| to look at, to fix | por revisar, por corregir | |
| surge | pico | |
| next step | siguiente paso | |
| what worked, what went wrong | qué funcionó, qué salió mal | |
| new content | contenido nuevo | |
| release, incident, experiment, audience | lanzamiento, incidente, experimento, audiencia | the kinds of note |
| start, end | inicio, fin | of a note. One without an end is “en curso” |
| share | porcentaje | of a whole. “% del total” over a column. The button is “Compartir” |
| organization, org | organización | |
| workspace | espacio de trabajo | |
| invite, invitation | invitación | |
| account | cuenta | |
| Sign in, Sign out, Sign up | Iniciar sesión, Cerrar sesión, Crear cuenta | |
| API key | clave de API | |
| public key, private key | clave pública, clave privada | |
| identity provider | proveedor de identidad | |
| SSO connection | conexión SSO | |
| issuer, client secret | emisor, secreto de cliente | |
| domain | dominio | |
| proxy | proxy, los proxies | the program on a customer's own site that passes events on to Pug |
| path, route | ruta | of an address, and what leads to the proxy in Cloudflare. Where both could be meant, it says which |
| name | subdominio | one on the customer's own domain that leads to Pug, such as `data.example.com`. Of a DNS record it is “nombre” |
| auto-join, Require SSO | unión automática, exigir SSO | |
| plan | plan | the Usage & billing tab is “Uso y facturación” |
| free allowance | límite gratuito | never “cuota”, which is also a fee |
| usage | uso | |
| billing period, billing portal | período de facturación, portal de facturación | |
| tier | tramo | |
| invoice, payment provider | factura, proveedor de pagos | |
| trial | período de prueba | |
| theme | tema | |
| light, dark | claro, oscuro | |
| project default | tema predeterminado del proyecto | the theme |
| variant, version, release | versión | of a theme |
| source | origen | where themes come from |
| contrast, colour vision | contraste, visión del color | |
| accent colour | color de acento | |
| colourblind-safe | para daltonismo | |
| tracking | seguimiento | collecting events, and consent to it. The Tracking health tab is “Seguimiento”, or the tabs don't fit |
| auto-tracking | seguimiento automático | |
| reporting timezone | zona horaria de los informes | |
| email | correo | “correo electrónico” as the name of a field |
| link by email | enlace por correo | |
| link, deep link | enlace, enlace profundo | |
| filter | filtro, filtrar | |
| is set, is not set | tiene valor, no tiene valor | in a filter |
| edits | cambios | |
| Done | Listo | |
| reload, refresh | recargar, actualizar | |
| Discard, Dismiss | Descartar | |
| Undo, Redo | Deshacer, Rehacer | |
| Retry, Try again | Reintentar | “Inténtalo de nuevo.” in a sentence |
| Copy, Duplicate | Copiar, Duplicar | |
| Paste, Import, Export | Pegar, Importar, Exportar | |
| template (of a dashboard) | plantilla | |
| press, a key | presionar | “pulsar” is Spain's |
| Save, Add | Guardar, Agregar | |
| Delete, Remove, Revoke | Eliminar, Quitar, Revocar | the key is “Supr”, as Spanish keyboards print it |
| pending | pendiente | |
| live demo | demo | |
| activity | actividad | |
| app, URL, CSP | la app, la URL, la CSP | feminine. “SDK” is masculine, and Pug takes no article |
| direct message, broadcast | chat directo, difusión | the kinds of chat |
| foreground, background | primer plano, segundo plano | of an app |
| computer, phone | equipo, teléfono | neither “ordenador” nor “computadora” |
| support | soporte | the people. “Contact support.” is “Escribe a soporte.” |
| big number | número destacado | the tile |
| idea | idea | what the team thinks brings people back or to a goal |
| test an idea, tested | evaluar, evaluada | what Pug does with it. “Comprobar” is also to prove, and “Probar ahora” reads as a free trial |
| hold up | confirmarse | what an idea does whose people did better than others like them |
| others like them | personas similares | the people whom those of an idea are compared with. “Similares” over a column, “casos similares” where they can be visits too |
| worth trying, not worth pushing | vale la pena probar, no vale la pena insistir | what the Ideas page says of a thing that people do |
| try something, tried before | probar, ya se probó | getting more people to do what the Ideas page names. What Pug does is “evaluar” |
| around {day} | hacia el {day} | when Pug can probably say more |
| reach a goal or a result | llegar a “{goal}”, alcanzar el resultado “{result}” | “Alcanzar” needs the noun before the name |
| likely real, could be chance | probablemente real, podría ser casualidad | what a difference between groups or periods is |
| visit | visita | in an idea, one visitor on one day |
| do an event | activar un evento | did it is “lo hizo”, and “Con esto” over a column of shares: “Lo hicieron 34 %” says that 34 % did it |
| more often | en más casos | in an idea, of a larger share of the people. What it says of them is “tienen más probabilidades de” |

## Portuguese

Brazilian. A browser set to European Portuguese opens the app in it too.

### Style

- Leave the pronoun out where the sentence reads well without it, else “você”.
- A button is an infinitive: Salvar. A step to take, in a sentence, is an imperative: Escolha um período. Something under way is a gerund with “…”: Carregando…. The name a screen reader gives a loading block is the same without “…”: Carregando eventos.
- An error starts with “Não foi possível”. An empty state says what isn't there: Nenhuma nota ainda.
- No word tells the gender of the reader or of a visitor: “Você entrou como {account}”, never “conectado”.
- A name or value is dropped in as it is, so nothing beside it may agree with it. Put a noun before it (o painel “{name}”), or put it after a colon (Tema instalado: {name}).
- In a `plural`, write one, many and other. `one` also covers 0 and 1,5, so it always shows the number: `#`, or the value the English shows. For exactly one, use `=1`. `many` is a whole number of millions, and takes “de”: 1.000.000 de eventos.
- Only the first word of a title takes a capital: Visão geral. Months and weekdays take none.
- “ ” for quotes. Straight quotes only around a key of a JSON file, as it is written there.
- An en dash between the two ends of a range, with spaces: {from} – {to}. It isn't used to join sentences: use a colon, a comma or two sentences.
- A no-break space (U+00A0) goes before a unit, and none before %: 5 min, 12%.
- A date without a year ends in a full stop (26 de dez.), so no sentence ends in one.
- A decimal is written with a comma, and a dot marks thousands.

### Words

| English | Portuguese | Note |
| --- | --- | --- |
| event | evento | |
| standard event | evento padrão | one whose name and properties Pug knows beforehand |
| come in | chegar | what an event does |
| none yet | nenhum ainda | beside the name of an event that hasn't come in |
| active event, passive event | evento ativo, evento passivo | a passive one came in without the person. The chip over the profiles says “último evento”, since “última visita: Passivo” would contradict itself. A column's head has “Últ.” |
| saved event | evento salvo | one name for several events, or for one under some conditions |
| property | propriedade | |
| Pug's name for an event or a property | nome usado pelo Pug | “Nome no Pug” over a column. The one that a site sends instead is “Nome enviado” there, and “o outro nome” in a sentence |
| Overview | Visão geral | |
| Live | Tempo real | the page |
| Insights, insight | Análises, análise | the page, and one chart with its query |
| Research | Explorar | the sidebar's group that starts with Insights. “Pesquisa” would be read as Search |
| chart | gráfico | |
| dashboard | painel | |
| tile | bloco | |
| line, area, bar, pie | linhas, áreas, barras, pizza | the charts |
| Profiles, profile | Perfis, perfil | |
| Notes, note | Notas, nota | |
| Members, member | Membros, membro | |
| Viewer, Member, Admin | Leitor, Membro, Administrador | the roles |
| role | função | |
| Settings | Configurações | |
| Appearance | Aparência | |
| trends | tendências | |
| funnel | funil | |
| sunburst | explosão solar | the chart, as Excel calls it |
| retention | retenção | |
| cohort | coorte | feminine |
| user flow, flow | fluxo de usuários, fluxo | |
| New and lost | Novas e perdidas | the chart of who is new, comes back, stays or is lost in each day, week or month |
| new, back after a break, stayed, lost | novas, de volta após uma pausa, ficaram, perdidas | its groups. They agree with “pessoas” |
| How often | Frequência | the chart of how many times each person did an event |
| Weekday and hour | Dia da semana e hora | the view of trends |
| busiest, quietest | maior movimento, menor movimento | the hours of a week, before one of them: “busiest Sunday, 01:00 (199)” |
| ranking, Top K | ranking | |
| came back | voltaram | what retention measures by itself |
| came back on or after, that day or later | voltaram nessa data ou depois, nesse dia ou depois | |
| first time ever, first time in these dates | primeira vez de todas, primeira vez nestas datas | when somebody starts in a retention |
| 24-hour days, day ranges | dias de 24 horas, intervalos de dias | the columns of a retention. Between day numbers the dash has no spaces: Dias 1–3 |
| sum per person, times per person, share of people so far | soma por pessoa, vezes por pessoa, porcentagem acumulada de pessoas | its other measures |
| number of people | número de pessoas | its unique users in total. “Pessoas únicas” are exceptional people |
| lifetime value | valor do cliente (LTV) | retention when it adds up what people pay |
| return on ad spend | retorno sobre o gasto com anúncios (ROAS) | |
| ad spend, spend | gasto com anúncios, gasto | what the ads cost |
| divided by, the event you divide by | divisor, evento divisor | a sum in a retention. The row's name has 64px |
| amount, refund | valor, reembolso | |
| breakdown, break down by | detalhamento, detalhar por | |
| granularity | granularidade | |
| time range, window, span | período | |
| prior period | período anterior | |
| measure, metric, aggregation | métrica | |
| total events, unique users | total de eventos, usuários únicos | the measures |
| average, sum, max, min | média, soma, máximo, mínimo | |
| median, percentile, standard deviation | mediana, percentil, desvio padrão | percentil 90, without an ordinal |
| average without extremes, most common value, different values | média sem extremos, valor mais frequente, valores distintos | “valores distintos em” a property, since “distintos de” is other than |
| conversion | conversão | “taxa de conversão” in a sentence |
| conversion window | período de conversão | how long people have to get through a funnel. The length itself is “em até 7 dias” |
| over time | ao longo do tempo | a funnel's rate as a line |
| final | com dados definitivos | a day whose number can't rise any more |
| completed, drop-off | concluíram, abandono | in a funnel |
| step | etapa | of a funnel or a flow. A next step is “próximo passo” |
| session | sessão | a visit |
| replay | gravação | a recorded visit that can be played, which is “reproduzir” |
| rage click, dead click | clique de raiva, clique sem efeito | many fast clicks in one spot, and one that changed nothing |
| visitor | visitante | |
| user | usuário | |
| people | pessoas | |
| trait | atributo | what an app says about its user |
| first seen, last seen | primeira visita, última visita | of a person. An event or an address is “último registro” |
| anonymous | anônimo | |
| OS | SO | |
| cookieless | sem cookies | |
| bot | bot | |
| crawler | crawler | never “rastreador”, which is also a tracker |
| request | solicitação | |
| automated traffic | tráfego automatizado | |
| AI | IA | assistente de IA, crawler de IA |
| AI answers, AI training, SEO tools | Respostas IA, Treino de IA, SEO | what a crawler is for, where there is little room |
| tool, prompt | ferramenta, prompt | what an MCP server offers an assistant |
| visits from AI | visitas via IA | |
| referrer | referenciador | |
| source, medium, campaign | origem, mídia, campanha | |
| channel | canal | |
| pageviews, screen views | visualizações de página, visualizações de tela | “visualizações” where there is little room |
| screen | tela | |
| journey, timeline | jornada, linha do tempo | |
| landing page | página de destino | |
| entry, exit | entrada, saída | the pages a session starts and ends on |
| bounce rate | taxa de rejeição | |
| visit duration | tempo de visita | |
| pages / session, screens / session | páginas/sessão, telas/sessão | |
| top 10 | top 10 | |
| goal | objetivo | what the team wants visitors to do |
| target line, target | linha de meta, meta | |
| analysis | cálculos | the chart options, since “análise” is an insight |
| rolling average | média móvel | |
| running total | total acumulado | |
| trend line, trend | linha de tendência, tendência | the straight line through a chart, and how fast it grows |
| usual, usually, unusual | normal, normalmente, fora do normal | more or fewer than usual is acima or abaixo do normal on its own, and “mais” or “menos … que o normal” around a noun |
| usual range | faixa normal | the band behind a line, which is itself the “faixa sombreada”, so the text under a chart calls it “valores normais”. A number in it is “dentro do normal” |
| not seen, not counted | não detectado, não contado | |
| still counting | ainda contando | an hour, a day or a funnel whose number can still rise. Up to when one was counted is “contado até” |
| to look at | a conferir | |
| surge | pico | |
| next step | próximo passo | |
| what worked, what went wrong | o que funcionou, o que deu errado | |
| new content | novo conteúdo | |
| release, incident, experiment, audience | lançamento, incidente, experimento, audiência | the kinds of note |
| start, end | início, término | of a note. One without an end is “em curso” |
| share | participação | of a whole. “% do total” over a column, “porcentagem” in a sentence. The button is “Compartilhar” |
| organization, org | organização | |
| workspace | espaço de trabalho | |
| invite, invitation | convite | |
| account | conta | |
| Sign in, Sign out, Sign up | Entrar, Sair, Criar conta | |
| API key | chave de API | |
| public key, private key | chave pública, chave privada | |
| identity provider | provedor de identidade | |
| SSO connection, sign in through SSO | conexão SSO, entrar com SSO | |
| issuer, client secret | emissor, segredo do cliente | |
| domain | domínio | |
| proxy | proxy | the program on a customer's own site that passes events on to Pug |
| path, route | caminho, rota | of an address, and what leads to the proxy in Cloudflare |
| name | subdomínio | one on the customer's own domain that leads to Pug, such as `data.example.com`. Of a DNS record it is “nome” |
| auto-join, Require SSO | entrada automática, exigir SSO | |
| plan | plano | the Usage & billing tab is “Uso e cobrança” |
| free allowance | cota gratuita | “Cota” in the sidebar |
| usage | uso | |
| billing period, billing portal | período de cobrança, portal de cobrança | |
| tier | faixa | |
| invoice, payment provider | fatura, provedor de pagamentos | |
| trial | período de teste | |
| theme | tema | |
| light, dark | claro, escuro | |
| project default | tema padrão do projeto | the theme |
| variant, version | versão | of a theme |
| contrast, colour vision | contraste, visão de cores | |
| accent colour | cor de destaque | |
| colourblind-safe | para daltonismo | |
| tracking | coleta de dados | collecting events, and the Tracking health tab. Consent to it is “rastreamento” |
| reporting timezone | fuso horário dos relatórios | |
| email | e-mail | |
| link by email | link por e-mail | |
| filter | filtro, filtrar | |
| is set, is not set | tem valor, não tem valor | in a filter |
| edits | alterações | |
| Discard | Descartar | |
| Undo, Redo | Desfazer, Refazer | |
| Retry, Try again | Tentar novamente | “Tente novamente.” in a sentence |
| Dismiss | Dispensar | |
| Copy, Duplicate | Copiar, Duplicar | |
| Paste, Import, Export | Colar, Importar, Exportar | |
| template (of a dashboard) | modelo | |
| Revoke | Revogar | |
| pending | pendente | |
| live demo | demonstração | |
| activity | atividade | |
| URL, thread | a URL, a thread | feminine |
| direct message, broadcast | conversa direta, transmissão | the kinds of chat |
| foreground, background | primeiro plano, segundo plano | of an app |
| idea | ideia | what the team thinks brings people back or to a goal |
| test an idea, tested | testar, testada | what Pug does with it |
| hold up | confirmar-se | what an idea does whose people did better than others like them |
| others like them | pessoas semelhantes | the people whom those of an idea are compared with. “Semelhantes” over a column, “casos semelhantes” where they can be visits too |
| worth trying, not worth pushing | vale a pena tentar, não vale a pena insistir | what the Ideas page says of a thing that people do |
| try something, tried before | tentar, já foi tentado | getting more people to do what the Ideas page names. What Pug does is “testar” |
| around {day} | por volta de {day} | when Pug can probably say more |
| reach a goal or a result | chegar a “{goal}”, chegar ao resultado “{result}” | |
| likely real, could be chance | provavelmente real, pode ser obra do acaso | what a difference between groups or periods is |
| visit | visita | in an idea, one visitor on one day |
| do an event | acionar um evento | did it is “fez isso”, and “Quem fez” over a column of shares: “Fizeram 34%” says that 34% did it |
| more often | em mais casos | in an idea, of a larger share of the people. What it says of them is “tem mais chance de” |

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
- A date with a year ends in «г.», and a short month in a full stop of its own (20 сент.), so no full stop follows either. Keep a date that is a value away from the end of the sentence, and a shortened number too (1 тыс.).
- A decimal is written with a comma.

### Words

| English | Russian | Note |
| --- | --- | --- |
| event | событие | |
| standard event | стандартное событие | one whose name and properties Pug knows beforehand |
| come in | прийти | what an event does |
| none yet | пока нет | beside the name of an event that hasn't come in |
| active event, passive event | активное событие, пассивное событие | a passive one came in without the person. The word on its own is neuter too: «пассивное». The chip over the profiles says «последнее событие», since «последний визит: пассивное» would contradict itself |
| saved event | сохранённое событие | one name for several events, or for one under some conditions |
| property | свойство | |
| Pug's name for an event or a property | название, принятое в Pug | over a column «Название в Pug». The one that a site sends instead is «ваше название» |
| Overview | Обзор | |
| Live | Сейчас | the page |
| Insights | Аналитика | the page: «Открыть в Аналитике» |
| insight | отчёт | one chart with its query |
| Research | Исследования | the sidebar's group that starts with Insights |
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
| sunburst | солнечные лучи | the chart, as Excel calls it |
| retention | удержание | |
| cohort | когорта | |
| user flow, flow | пути пользователей, пути | |
| New and lost | Новые и ушедшие | the chart of who is new, comes back, stays or is lost in each day, week or month |
| new, back after a break, stayed, lost | новые, вернулись после перерыва, остались, ушли | its groups |
| How often | Как часто | the chart of how many times each person did an event |
| Weekday and hour | День недели и час | the view of trends |
| busiest, quietest | активнее всего, тише всего | the hours of a week, before one of them: “busiest Sunday, 01:00 (199)” |
| ranking, Top K | рейтинг | |
| came back | вернулись | what retention measures by itself |
| came back on or after, that day or later | вернулись тогда или позже, в этот день или позже | |
| first time ever, first time in these dates | самый первый раз, первый раз в эти даты | when somebody starts in a retention |
| 24-hour days, day ranges | дни по 24 часа, интервалы дней | the columns of a retention. Between day numbers the dash has no spaces: Дни 1–3 |
| sum per person, times per person, share of people so far | сумма на человека, событий на человека, накопленная доля людей | its other measures |
| number of people | число людей | its unique users in total. “Уникальные люди” are exceptional people |
| lifetime value | ценность клиента (LTV) | retention when it adds up what people pay |
| return on ad spend | окупаемость рекламы (ROAS) | |
| ad spend, spend | расходы на рекламу, расходы | what the ads cost |
| divided by, the event you divide by | делитель, событие-делитель | a sum in a retention. The row's name has 64px |
| amount, refund | сумма, возврат | |
| breakdown | разбивка | |
| granularity | детализация | |
| time range, window, span | период | |
| prior period | предыдущий период | |
| measure, metric, aggregation | показатель | |
| median, percentile, standard deviation | медиана, процентиль, стандартное отклонение | 90-й процентиль |
| average without extremes, most common value, different values | среднее без крайних значений, самое частое значение, число разных значений | |
| conversion | конверсия | |
| conversion window | период конверсии | how long people have to get through a funnel. The length itself is «срок 7 дней», which keeps it in the nominative |
| over time | динамика | a funnel's rate as a line. The kind of chart is «тренды» |
| final | с окончательными данными | a day whose number can't rise any more |
| session | сессия | a visit. A signed-in session is «сеанс» |
| replay | запись сессии | a recorded visit that can be played. «Записи сессий» is the page, and «запись» is enough inside it. What is on or off is «запись сессий», in the singular |
| rage click, dead click | яростный клик, клик впустую | many fast clicks in one spot, and one that changed nothing |
| visitor | посетитель | |
| user | пользователь | |
| people | люди | after a number: 5 человек |
| anonymous | аноним | |
| cookieless | без cookie | |
| bot | бот | |
| crawler | краулер | |
| automated traffic | автоматический трафик | |
| AI | ИИ | ИИ-ассистент, ИИ-краулер |
| tool, prompt | инструмент, промпт | what an MCP server offers an assistant |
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
| trend line, trend | линия тренда, тренд | the straight line through a chart, and how fast it grows |
| usual | обычно | |
| usual range | обычный диапазон | the band behind a line. A number in it is «в пределах обычного» |
| still counting | подсчёт идёт | an hour, a day or a funnel whose number can still rise. Until a day is «до конца {day}», since «до {day}» can leave that day out. Up to when one was counted is «посчитано до» |
| goal | цель | what the team wants visitors to do |
| idea | идея | what the team thinks brings people back or to a goal |
| test an idea, tested | проверить идею, проверена | what Pug does with it |
| hold up | подтверждаться | what an idea does whose people did better than others like them |
| others like them | похожие на них | the people whom those of an idea are compared with |
| worth trying, not worth pushing | стоит попробовать, не стоит продвигать | what the Ideas page says of a thing that people do |
| try something, tried before | пробовать, уже пробовали | getting more people to do what the Ideas page names. What Pug does is «проверять» |
| around {day} | примерно к {day} | when Pug can probably say more |
| reach a goal or a result | дойти до результата «{goal}» | the noun goes before the name, which can't be declined |
| likely real, could be chance | вряд ли случайность; возможно, случайность | what a difference between groups or periods is. «Реально» is colloquial |
| visit | визит | in an idea, one visitor on one day |
| do an event | произойти, быть | «у кого второго события не было». Those who did it are «кто это сделал»: «на каждого, кто это сделал» |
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
| proxy | прокси | the program on a customer's own site that passes events on to Pug. It keeps its form in every case |
| path, route | путь, маршрут | of an address, and what leads to the proxy in Cloudflare |
| name | поддомен | one on the customer's own domain that leads to Pug, such as `data.example.com`. Of a DNS record it is «имя» |
| ad blocker, to stop | блокировщик рекламы, блокировать | what it does with events. «Задерживать» would read as to delay them |
| link by email | ссылка из письма | |
| edits | правки | |
| Discard | Сбросить | |
| Undo, Redo | Отменить, Вернуть | |
| Retry | Повторить | |
| Try again | Попробовать ещё раз | «Попробуйте ещё раз» in a sentence |
| Dismiss | Скрыть | |
| dismiss a notification | закрыть | on a phone or a computer |
| Duplicate | Создать копию | |
| Copy | Копировать | in a menu beside Duplicate it is «Копировать в буфер обмена», or the two read the same |
| Paste, Import, Export | Вставить, Импортировать, Экспортировать | |
| template (of a dashboard) | шаблон | |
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
| standard event | 标准事件 | one whose name and properties Pug knows beforehand |
| come in | 收到 | what an event does, as Pug sees it: 收到事件后 |
| none yet | 暂无 | beside the name of an event that hasn't come in |
| active event, passive event | 主动事件, 被动事件 | a passive one came in without the person. The chip over the profiles says 最近事件, since 最近访问 with 被动 would contradict itself |
| saved event | 已保存的事件 | one name for several events, or for one under some conditions |
| property | 属性 | |
| Pug's name for an event or a property | Pug 使用的名称 | the one that a site sends instead is 你发送的名称 over a column, 另一个名称 in a sentence |
| Overview | 概览 | |
| Live | 实时 | the page |
| Insights, insight | 分析 | the page, and one chart with its query |
| Research | 研究 | the sidebar's group that starts with Insights |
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
| sunburst | 旭日图 | the chart, as Excel calls it |
| retention | 留存 | |
| cohort | 同期群 | |
| user flow, flow | 用户路径, 路径 | a transition in it is 流转 |
| New and lost | 新增与流失 | the chart of who is new, comes back, stays or is lost in each day, week or month |
| new, back after a break, stayed, lost | 新增, 回流, 留存, 流失 | its groups. Who came back in a retention is 回访 |
| How often | 频次 | the chart of how many times each person did an event |
| Weekday and hour | 星期和小时 | the view of trends |
| busiest, quietest | 高峰, 低谷 | the hours of a week, before one of them: “busiest Sunday, 01:00 (199)” |
| ranking, Top K | 排行 | |
| came back | 回访 | what retention measures by itself |
| came back on or after, that day or later | 当期或之后回访，当天或之后回访 | |
| first time ever, first time in these dates | 历史首次，所选日期内首次 | when somebody starts in a retention |
| 24-hour days, day ranges | 24小时为一天，天数区间 | the columns of a retention. A calendar day is 自然日. Between day numbers the dash has no spaces: 第1–3天 |
| sum per person, times per person, share of people so far | 人均值, 人均次数, 累计人数占比 | its other measures |
| number of people | 人数 | its unique users in total |
| lifetime value | 生命周期价值（LTV） | retention when it adds up what people pay |
| return on ad spend | 广告支出回报率（ROAS） | |
| ad spend, spend | 广告支出, 支出 | what the ads cost |
| divided by, the event you divide by | 除数, 作为除数的事件 | a sum in a retention |
| amount, refund | 金额, 退款 | |
| breakdown | 细分 | |
| granularity | 粒度 | |
| time range, window, span | 时间范围 | one that is measured is 时段 |
| prior period | 上一周期 | |
| measure, metric, aggregation | 指标 | |
| total events, unique users | 事件总数, 独立用户 | the measures |
| average, sum, max, min | 平均值, 总和, 最大值, 最小值 | |
| median, percentile, standard deviation | 中位数, 百分位数, 标准差 | 第90百分位数 |
| average without extremes, most common value, different values | 平均值（不含极值）, 最常见的值, 不同值数量 | |
| conversion | 转化 | 转化率 beside a percentage |
| conversion window | 转化窗口 | how long people have to get through a funnel. The length itself is 7天内 |
| over time | 随时间变化 | a funnel's rate as a line |
| final | 数据已最终确定 | a day whose number can't rise any more. Before a noun it is 最终 |
| completed, drop-off | 完成, 流失 | in a funnel |
| session | 会话 | a visit. A signed-in session is 登录 |
| replay | 回放 | a recorded visit that can be played. 会话回放 is the page and the feature |
| previous page, next page | 上一个页面, 下一个页面 | of the site somebody visited, in a replay. 上一页 and 下一页 turn the pages of a list |
| rage click, dead click | 愤怒点击, 无响应点击 | many fast clicks in one spot, and one that changed nothing. 无效点击 is an ad's invalid click |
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
| tool, prompt | 工具, 提示词 | what an MCP server offers an assistant |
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
| idea | 想法 | what the team thinks brings people back or to a goal |
| test an idea, tested | 验证 | what Pug does with it |
| hold up | 成立 | what an idea does whose people did better than others like them |
| others like them | 类似的人 | the people whom those of an idea are compared with |
| worth trying, not worth pushing | 值得一试, 不值得投入 | what the Ideas page says of a thing that people do |
| try something, tried before | 尝试, 之前尝试过 | getting more people to do what the Ideas page names. What Pug does is 验证 |
| around {day} | {day}前后 | when Pug can probably say more |
| reach a goal or a result | 达成“{goal}” | |
| likely real, could be chance | 很可能是真实差异, 可能只是偶然 | what a difference between groups is. Of a change since the period before it is 很可能是真实变化 |
| visit | 访问 | in an idea, one visitor on one day: 3次访问 |
| do an event | 触发事件 | did it is 这样做过, and those who did it are 触发者 in a value for each of them: 触发者人均值 |
| average per user | 人均次数 | the measure |
| rolling average | 移动平均 | |
| running total | 累计 | |
| trend line, trend | 趋势线, 趋势 | the straight line through a chart, and how fast it grows |
| usual, usually, unusual | 平常, 平常, 异常 | |
| usual range | 平常范围 | the band behind a line |
| surge | 激增 | a note about one is 流量激增备注 |
| next step | 下一步 | took one is 采取了下一步行动 |
| what worked, what went wrong | 哪些奏效了, 出了什么问题 | |
| not seen, not counted | 未检测到, 未统计 | |
| still counting | 仍在统计 | an hour, a day or a funnel whose number can still rise. Until a time it is 统计持续到, and up to when one was counted 统计截至 |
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
| proxy | 代理 | the program on a customer's own site that passes events on to Pug |
| path, route | 路径, 路由 | of an address, and what leads to the proxy in Cloudflare |
| name | 子域名 | one on the customer's own domain that leads to Pug, such as `data.example.com`. Of a DNS record it is 名称 |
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
| dismiss a notification | 清除 | on a phone or a computer. 忽略 is to take no notice of it, which sends no event |
| Copy | 复制 | |
| Duplicate | 创建副本 | |
| Paste, Import, Export | 粘贴, 导入, 导出 | |
| template (of a dashboard) | 模板 | |
| Revoke | 撤销 | an invite or a key |
| emoji | 表情符号 | |
| pending | 待接受, 待验证 | an invite, a domain |
| live demo | 在线演示 | |
| support | 客服 | the people |
| activity | 活跃情况 | the heading. One thing someone did is 活动 |
| conversation | 对话 | in a chat |
| pathname | 页面路径 | |
| big number | 指标卡 | the tile |
