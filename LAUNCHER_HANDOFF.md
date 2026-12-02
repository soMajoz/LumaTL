# LumaTL Launcher UI handoff

Дата handoff: 29 сентября 2026

## Задача

Продолжить перенос утверждённого standalone-макета Лаунчера в Tauri desktop
loader в `E:\LumaTranslate`, ветка `main`. Пользователь потребовал, чтобы
экран входа гармонировал с самим Лаунчером, а не выглядел отдельным продуктом.
Сохранять все существующие tracked/untracked правки. Не использовать
`git reset`, `git checkout`, `git clean`, не удалять пользовательскую работу.
Не читать, не печатать и не копировать `.env`, пароли, токены, ключи, SMTP или
Cloud.ru credentials.

Пользователь явно разрешил редактировать экран Лаунчера и входа, запускать
тесты, сборку и браузерную проверку. В последнем запросе попросил подготовить
handoff и стартовый prompt для другого чата.

## Принятый дизайн / reference

Standalone макет открыт у пользователя:

- URL: `http://localhost:4320/lumatl-launcher-mockup.html`
- Файл: `C:\Users\gagar\.codex\visualizations\2026\09\29\lumatl-launcher-mockup\lumatl-launcher-mockup.html`
- Растровые/векторные обложки уже присутствуют в репозитории:
  `apps/desktop-loader/public/assets/{aurora-letters,afterlight-protocol,velvet-season}.svg`

Дизайн: тёмная оболочка настольного приложения, декоративная оконная строка,
левая навигация, крупный spotlight «Вернуться к игре», визуальный каталог с
обложками, доступы FREE/VIP/PREMIUM разными цветами; игры более высокого
тарифа остаются видны, но явно отмечены как недоступные для тарифа текущего
аккаунта. Вход должен использовать те же brand lockup, цвета, рамки, стиль
кнопок и preview интерфейса Лаунчера.

## Текущая стадия — НЕ ЗАВЕРШЕНО

В этой сессии частично перенесена логика/markup, но CSS и document title/lang
ещё не перенесены. Текущая реализация не проходит `tests/desktop-loader-design-contract.test.mjs`
и не проверена сборкой или в браузере после изменений.

### Уже есть/изменено

- `apps/desktop-loader/src/App.tsx` — крупный незавершённый diff:
  - русские подписи shell, login, профиль и частично modal/chat;
  - login с device binding сохранён (`getDeviceFingerprint`, `login` с
    `deviceName: "Windows desktop"` и fingerprint);
  - `/me/cabinet`, активные device sessions, недавние запуски и роль account
    подключены/показываются;
  - spotlight, русский каталог, tier-aware locked карточки;
  - `GameModal` вызывает существующий launch flow и обновляет recent launches.
- `apps/desktop-loader/src/api.ts` — имел незакоммиченные изменения до этой
  работы: `LauncherAccountCabinet`, `loadAccountCabinet()`,
  `revokeAccountDevice()`. Не переопределять их без необходимости.
- `apps/desktop-loader/src/catalog-access.ts` — новый helper:
  `getCatalogCardAccess()` оставляет карточки открываемыми, показывает
  upgrade hint и запрещает UI launch attempt, если уровень доступа ниже или
  runtime недоступен. Сервер по-прежнему является окончательным контролем.
- `apps/desktop-loader/src/profile-data.ts` — ранее существовавшая в рабочем
  дереве логика локальной безопасной истории успешных запусков.
- `tests/desktop-loader-catalog-access.test.ts` — новый access unit test.
- `tests/desktop-loader-profile-data.test.ts` — существующий в worktree test.
- `tests/desktop-loader-design-contract.test.mjs` — новый contract test,
  сейчас ожидаемо падает, первое сообщённое несовпадение:
  `Desktop launcher design copy missing: Вернуться к игре`.
  Соответствующий текущий markup перенесён в точке header как
  `ВЕРНУТЬСЯ К ИГРЕ · ВЕРСИЯ ...`, но контракт пока не синхронизирован.

### Ещё не сделано (важно)

- `apps/desktop-loader/src/styles.css` не менялся: по-прежнему старая
  палитра/DOM-схема и старый login layout. Нужно написать полноценные стили
  для уже имеющегося нового markup и responsive breakpoints.
- `apps/desktop-loader/index.html` не менялся: `lang="en"`, title
  `LumaTL Loader`.
- `apps/desktop-loader/src-tauri/tauri.conf.json` сейчас title
  `LumaTL Loader`; проверь и локализуй title, если это соответствует
  согласованной задаче.
- Закончить русскую локализацию оставшихся English strings в `App.tsx`,
  особенно `GameModal`, `ChatView` — в том числе сообщения native/API ошибок
  где целесообразно.
- Исправить передачу тарифа в `GameModal`: invocation уже передаёт
  `accountTier`, но signature компонента его не принимает. Кнопка в модалке
  использует `access.canAttemptLaunch`, однако `access` в её scope не объявлен.
  Это явный TypeScript blocker. Вычислять доступ через `getCatalogCardAccess`
  в modal scope; существующий `createLaunchSession -> startProvider` flow не
  менять, сервер остаётся окончательным авторитетом доступа.
- Проверить `roleLabels`: серверные роли `customer`, `translator`, `publisher`,
  `reviewer`, `moderator`, `admin`, `super_admin`.
- Design contract сейчас проверяет некоторые CSS-классы `launcher-shell`,
  `window-bar`, `login-preview` и т.п. Уточнить устаревшие assertions и
  синхронизировать с итоговым дизайном. Сначала добиваться честной red,
  затем green.
- Возможное несоответствие между главной Library filter и макетом: сейчас
  `Library` показывает все игры, `Browse catalog` — полный каталог. Проверить
  исходный route flow, оставить понятную UX-модель; не выдумывать mock
  данные. Remote catalog в API — источник карточек.
- Текущий status pill в верхней панели обозначает синхронизацию каталога, не
  provider. Не переименовывать его в provider state.
- Разработать браузерный QA: login screen и authenticated shell/profile,
  catalog search/tier filter, locked-state details, modal, launch UI gate и
  mobile. Не вводить реальные credentials. Можно выставить фиктивный
  localStorage state только для visual QA, не показывать/снимать настоящие
  токены.

## Последние тестовые сведения

Последний фактически запущенный design contract:

```text
node tests/desktop-loader-design-contract.test.mjs
FAIL: Desktop launcher design copy missing: Вернуться к игре
```

Access helper test после исправления helper проходил ранее в этой сессии:

```text
pnpm exec vitest run tests/desktop-loader-catalog-access.test.ts
2 tests passed
```

Сборка и браузерный QA после текущих незавершённых правок не запускались. Повторить все проверки после изменений.
Сборка ранее однажды проходила на промежуточной реализации, это не подтверждает
текущий изменённый App:

```text
pnpm --filter @lumatl/desktop-loader build
```

## Guardrails

- Не менять production provider/bootstrap/API security flows, кроме чисто
  необходимого UI payload-consumption.
- DLL injection, memory patching, executable patching, protection bypass —
  явные non-goals.
- Не модифицировать и не распространять сторонние игровые файлы.
- Не просить у пользователя пароль; не включать credentials в браузерные
  скриншоты, logs или handoff.
- Сохранить существующие tracked/untracked изменения.
- Не создавать branch/commit/push без запроса.
- В `git status` уже много пользовательских изменений, включая Website/API,
  ops, production work; не трогать их в задаче Лаунчера.
- Не считать задачу законченной без свежих test/build + Browser UI QA.

## Предпочтительный следующий порядок

1. Прочитать эту заметку, `CONTEXT_HANDOFF.md`, `README.md`,
   `docs/operations/production-runbook.md`; проверить `git status`.
2. Осмотреть незавершённый App diff и проверить JSX/types; сохранить имеющиеся
   изменения.
3. Запустить design contract, исправить конкретные drift/errors.
4. Написать CSS для одного cohesive design system: `#080f17`, `#0d1724`,
   `#142337`, paper `#f3efe6`, coral `#ff8066`, yellow `#ffd167`,
   blue `#86b9ff`, green `#77d7af`; Manrope/DM Mono, карточки с мягкими
   10-25px radius, тонкие контрастные границы, motion + reduced motion.
   Existing shared-ui tokens use different aqua/gold colors, so override them
   locally in loader root/shell; don't change shared token package.
5. Перевести document/window title на русский.
6. Прогнать:
   `node tests/desktop-loader-design-contract.test.mjs`
   `pnpm exec vitest run tests/desktop-loader-catalog-access.test.ts tests/desktop-loader-profile-data.test.ts`
   `pnpm --filter @lumatl/desktop-loader build`
   `git diff --check`
7. Browser plugin доступен через CUA. Использовать существующий IAB макет
   tab как reference и открыть/проверить local loader app. Для Desktop loader
   при необходимости поднять проектный Vite на localhost:5173, без реального
   API/auth. Пользователь явно разрешил это в чате.
8. Сделать desktop + mobile визуальные проверки; проверить UI flow с тестовым
   auth state. Никаких настоящих аккаунтов/секретов.
9. Финально сообщить что изменено, тесты/сборка/browser checks с точным
   статусом, что осталось ограниченным. Ссылки файлов абсолютные.

## Стартовый промпт для нового агента

```text
Продолжи реализацию handoff из E:\LumaTranslate\LAUNCHER_HANDOFF.md.
Сначала прочитай его и файлы, перечисленные в начале, затем посмотри git
status и все незакоммиченные правки desktop-loader. Работай в текущем worktree
на main, не очищай и не откатывай никаких tracked/untracked изменений.

Задача: закончить faithful перенос открытого и утверждённого макета
http://localhost:4320/lumatl-launcher-mockup.html в Tauri desktop loader,
особенно полноценные согласованные стили в
apps/desktop-loader/src/styles.css, русскую локаль/title в
apps/desktop-loader/index.html и оставшуюся локализацию App.tsx. Экран
входа обязан использовать тот же дизайн-язык и palette, а не старую отдельную
страницу. Сначала осмотри уже внесённый App diff, не перезаписывай его.

Сохрани существующий login device-binding и launch flow
createLaunchSession -> startProvider; account-tier card state не должен
скрывать catalog cards, окончательное решение по доступу остаётся на сервере.
Не трогай production API/provider/bootstrap. DLL injection, memory patching,
executable patching, protection bypass и изменение/распространение игровых
файлов — non-goals.

Запусти/исправь contract и access/profile tests, desktop-loader build,
git diff --check, затем выполни browser QA с desktop и mobile viewports,
без реальных credentials; пользователь разрешил правки, тесты, сборку и
browser QA. Перед завершением обязательно свежая проверка. Не показывай
пароли, токены, ключи, SMTP/Cloud.ru данные и содержимое .env. Не коммить
и не пушь без отдельной просьбы.
```

