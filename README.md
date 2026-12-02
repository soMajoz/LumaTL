# LumaTL

Приватный загрузчик переводов для игр на Ren'Py. LumaTL устанавливает только файлы перевода и запускает уже установленную у пользователя игру с локальным провайдером перевода. Оригинальные файлы игры LumaTL не распространяет.

## Содержание

- [Возможности](#возможности)
- [Структура репозитория](#структура-репозитория)
- [Требования](#требования)
- [Быстрый старт](#быстрый-старт)
- [Как устроен запуск игры](#как-устроен-запуск-игры)
- [Безопасность](#безопасность)
- [Конфигурация API](#конфигурация-api)
- [Публичный API (основные маршруты)](#публичный-api-основные-маршруты)
- [Сборка и обновления лаунчера](#сборка-и-обновления-лаунчера)
- [Развёртывание](#развёртывание)
- [Документация](#документация)

## Возможности

- **Определение игры.** Адаптер Ren'Py находит установки в известных каталогах, библиотеке Steam и в путях, которые подтвердил пользователь. Каждая установка проверяется по движку, версии и отпечатку файлов.
- **Подбор перевода по версии.** Сервер выбирает самый новый опубликованный релиз, который точно совпадает с версией игры. Ближайшая версия никогда не подставляется: игра версии `2` не получит пакет для `2.1.2`. Если подходящего релиза нет, возвращается причина `no_compatible_release`.
- **Защищённая доставка.** Пакеты перевода шифруются AES-256-GCM, манифесты подписываются RSA-SHA256, ключи релизов оборачиваются серверным мастер-ключом или AWS KMS. Расшифровка происходит только в памяти провайдера.
- **Одноразовые запуски.** На каждый запуск выдаётся короткоживущая сессия и одноразовый grant. Provider-токен никогда не возвращается в React-слой.
- **Безопасные обновления лаунчера.** Нативный хост проверяет подписанный манифест, требует HTTPS в release-сборке, проверяет SHA-256 установщика и только после этого запускает MSI или EXE.
- **Роли и управление.** Аккаунты, роли издателей и переводчиков, ограничения по тайтлам, согласование публикаций, аудит, баг-репорты, уведомления и чаты по тайтлам.

## Структура репозитория

| Путь | Назначение |
| --- | --- |
| `apps/desktop-loader` | Лаунчер на React/Vite и нативная оболочка Tauri (Rust) |
| `apps/api-server` | API: аккаунты, подписки, релизы, запуски, поддержка |
| `apps/web-site` | Публичный сайт и личный кабинет |
| `apps/admin-panel` | Панель управления релизами и пользователями |
| `packages/renpy-adapter` | Определение Ren'Py-игр и план запуска |
| `packages/shared-types` | Манифесты пакетов и контракты API |
| `packages/shared-ui` | Токены дизайна и базовые компоненты LumaTL |
| `tools/package-builder` | Сборщик подписанных манифестов пакетов |
| `tools/renpy-inspector` | CLI для проверки папки игры |
| `docs/` | Эксплуатация, дизайн и юридические черновики |

## Требования

- Windows 10/11 (локальный провайдер использует Windows Named Pipe)
- Node.js (актуальная LTS-версия)
- pnpm 9.15.4 (`packageManager` в `package.json`)
- Rust и Cargo, для сборки нативной части Tauri
- PostgreSQL, если нужен режим с сохранением данных. Без него API работает в демо-режиме для тестов и предпросмотра

## Быстрый старт

```powershell
pnpm install
pnpm test
pnpm --filter @lumatl/desktop-loader dev
```

Другие dev-команды из корня:

```powershell
pnpm dev:api      # API-сервер
pnpm dev:site     # публичный сайт
pnpm dev:admin    # панель администратора
pnpm typecheck    # проверка типов
```

Команды `dev` для API и лаунчера сами собирают `shared-types`, поэтому свежий clone не требует предварительной сборки.

## Как устроен запуск игры

1. Пользователь подтверждает папку установки. Переводчик не выбирает пакет вручную.
2. Лаунчер проверяет игру и запрашивает у API сессию запуска. API проверяет статус аккаунта, подписку, привязку устройства, установку, версию и отпечаток.
3. Нативный хост один раз запрашивает grant, атомарно забирает артефакт и передаёт данные провайдеру.
4. Провайдер держит расшифрованный перевод только в памяти и отдаёт его игре через локальный канал.
5. На время запуска в игру добавляется Ren'Py-хук начальной загрузки. При выходе из игры хук удаляется.

Если лаунчер был прерван, нативный хост удаляет оставшийся хук только тогда, когда его содержимое точно совпадает с файлом из LumaTL. Чужой файл с тем же именем не трогается, запуск блокируется до проверки.

Файлы перевода никогда не записываются в папку игры.

## Безопасность

- Пароли, токены и ключи не попадают в репозиторий. Примеры окружения содержат только плейсхолдеры, реальные значения хранятся в `.env.*` (они игнорируются Git) или в менеджере секретов.
- Приватные ключи подписи манифестов и обновлений хранятся вне репозитория под управлением релизного конвейера.
- Production-запуск API работает по принципу fail-closed: без сильного секрета аутентификации, PostgreSQL, ключей проверки, секрета вебхуков биллинга, настроек хранилища и SMTP сервер не стартует.
- Native-маршруты регистрации установки и выдачи grant доступны только из нативного хоста. Публичный CORS ограничен `LUMATL_ALLOWED_ORIGINS`.
- Все важные изменения пишутся в аудит. Удаление релизов запрещено, а очистка архивов доступна только суперадминистратору с явной причиной.
- Подписание Authenticode сейчас не используется, поэтому установщики могут показывать предупреждение Windows. Подписанные манифесты обновлений и переводов обязательны.

## Конфигурация API

Основные переменные окружения (полный список в [`docs/operations/production.env.example`](docs/operations/production.env.example) и [`docs/operations/staging.env.example`](docs/operations/staging.env.example)):

| Переменная | Назначение |
| --- | --- |
| `DATABASE_URL` | Подключение к PostgreSQL. Миграции применяются при старте |
| `LUMATL_AUTH_SECRET` | Секрет для токенов доступа, обязательно уникальный |
| `LUMATL_METRICS_TOKEN` | Токен для `/metrics`, минимум 32 символа |
| `LUMATL_BILLING_WEBHOOK_SECRET` | Проверка HMAC вебхуков биллинга |
| `LUMATL_ARTIFACT_MAX_BYTES` | Максимальный размер артефакта |
| `LUMATL_ARTIFACT_BODY_LIMIT_BYTES` | Лимит тела загрузки артефакта |
| `LUMATL_ALLOWED_ORIGINS` | Разрешённые origin для браузерного CORS |
| `LUMATL_LOADER_UPDATE_PUBLIC_KEY_PEM` | Публичный ключ для проверки обновлений лаунчера (задаётся при сборке) |

Создать первого суперадминистратора:

```powershell
$env:LUMATL_BOOTSTRAP_EMAIL = "admin@example.com"
$env:LUMATL_BOOTSTRAP_PASSWORD = "<длинный пароль>"
pnpm --filter @lumatl/api-server db:bootstrap
```

Проверки состояния: `GET /health` (живость) и `GET /ready` (готовность, включая PostgreSQL).

## Публичный API (основные маршруты)

| Группа | Маршруты |
| --- | --- |
| Аутентификация | `POST /auth/login`, `/auth/refresh`, `/auth/logout`, `/auth/register`, `/auth/verify-email`, `/auth/password-reset/*` |
| Аккаунт | `GET /me`, `GET /me/cabinet`, `POST /auth/device/revoke` |
| Запуск игр | `POST /launch-sessions`, `POST /launch-sessions/:id/close`, `GET /installations` |
| Каталог и релизы | `GET /catalog/taxonomy`, `GET /games/:id/sources`, `GET /games/:id/translation?version=N` |
| Обновления | `GET /updates/loader`, `GET /runtime/adapters` |
| Поддержка | `POST /bug-reports`, `GET /notifications`, `GET /chat/threads` |
| Публикация | `POST /games/:id/releases`, `POST /releases/:id/actions`, `POST /approval-requests/:id/decide` |
| Администрирование | `GET /admin/users`, `PATCH /admin/users/:id/roles/:role`, `POST /admin/subscriptions/reconcile` |

Маршруты `provider-grant`, регистрации установки и проверки игры доступны только из нативного хоста.

Примеры:

```text
GET /games/game-aurora/translation?version=3
```

Ответ содержит выбранный релиз или причину отказа. Версия не подменяется.

## Сборка и обновления лаунчера

Сборка релиза требует публичный ключ обновлений, зашитый при компиляции, и хеш пакета адаптера:

```powershell
$env:LUMATL_LOADER_UPDATE_PUBLIC_KEY_PEM = Get-Content .\keys\lumatl-loader-update-public.pem -Raw
$env:LUMATL_RENPY_ADAPTER_RELEASE_SHA256 = (Get-FileHash .\releases\lumatl-renpy-adapter.signed.zip -Algorithm SHA256).Hash.ToLower()
pnpm --filter @lumatl/desktop-loader tauri:build
```

Версии лаунчера, оригинальной игры и пакетов перевода ведутся отдельно. Перед изменением версии лаунчера см. [`docs/operations/launcher-versioning.md`](docs/operations/launcher-versioning.md).

## Развёртывание

- Локальный стенд (PostgreSQL и API с шифрованным локальным хранилищем): `docker-compose.staging.yml`. Переменные берутся из локального `.env.staging`.
- Публичный сайт и админка: `docker-compose.production.yml` с профилем `public-edge` и конфигурацией [`Caddyfile`](Caddyfile). Профиль включается только после настройки DNS и SMTP.
- Мониторинг: [`docs/operations/prometheus.yml`](docs/operations/prometheus.yml), [`docs/operations/prometheus-alerts.yml`](docs/operations/prometheus-alerts.yml), [`docs/operations/alertmanager.yml`](docs/operations/alertmanager.yml).
- Smoke-проверка стенда: `@lumatl/staging-smoke`. Работает только с `https://api.lumatl.ru`. Без учётных данных в CI выполняются проверки здоровья, готовности и публичного каталога.
- Статус CI: [`.github/workflows/quality.yml`](.github/workflows/quality.yml).

Подробности по бэкапам, ротации KMS, подписанным релизам, DNS и SMTP: [`docs/operations/production-runbook.md`](docs/operations/production-runbook.md).

## Документация

- [Production runbook](docs/operations/production-runbook.md) — развёртывание, восстановление, мониторинг
- [Матрица требований](docs/operations/requirements-matrix.md) — подтверждение выполнения требований
- [Версионирование лаунчера](docs/operations/launcher-versioning.md)
- [Распространение лаунчера](docs/operations/launcher-distribution.md)
- [Художественные ассеты игр](docs/operations/game-artwork.md)

## Лицензия

Проект приватный. Все права защищены. Публичная лицензия не указана.
