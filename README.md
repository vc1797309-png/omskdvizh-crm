# ОмскДвиж · студия и CRM

Исходный код CRM и личного кабинета студии. Репозиторий содержит веб-приложение, API для ОмскДвиж, схему PostgreSQL и сгенерированные API-клиенты. Другие приложения рабочего пространства сюда не входят.

## Требования

- Node.js 24
- pnpm
- PostgreSQL

## Разработка

```sh
pnpm install
pnpm --filter @workspace/db run push
pnpm run typecheck
PORT=8080 pnpm --filter @workspace/api-server run dev
PORT=5173 BASE_PATH=/ pnpm --filter @workspace/omskdvizh-crm run dev
```

В Replit артефакт задаёт пути и порты автоматически. Вне Replit укажите адрес API через соответствующую конфигурацию прокси; веб-страница использует API по префиксу `/api`.

## Переменные окружения

Скопируйте названия из `.env.example` в защищённые секреты окружения. Не коммитьте заполненный `.env`.

Обязательны `DATABASE_URL`, `ADMIN_PASSWORD` и `SESSION_SECRET` (не менее 32 символов). Telegram и VK Mini Apps активируются только после добавления настроек провайдера. Продажа абонемента в CRM отмечает ожидающую оплату; код не проводит реальный платёж.

Подробные возможности, Telegram webhook и правила привязки профиля описаны в [`artifacts/omskdvizh-crm/README.md`](artifacts/omskdvizh-crm/README.md).

## Код API

`lib/api-spec/openapi.yaml` — контракт; после его изменения выполните `pnpm --filter @workspace/api-spec run codegen`. Серверные маршруты ОмскДвиж находятся в `artifacts/api-server/src/routes/` и `src/lib/` рядом с ними.
