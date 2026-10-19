# Viandas Tottis

Weekly vianda order from Tottis. Sexto publishes the menu, the user picks dishes and an address per day and presses
**Listo**, and Sexto places the order.

Data lives in a private Vercel Blob store, in one folder per week (`viandas/{week}/menu.json`, `choices.json`, `order.json`).
The page reads and writes it through `/api/viandas`, which needs a session. Sexto uses `/api/viandas-sexto`.

Environment variables (Vercel, Production, sensitive):
- `BLOB_READ_WRITE_TOKEN`: added when the private Blob store is connected to the project.
- `VIANDAS_SEXTO_TOKEN`: Sexto sends it to `/api/viandas-sexto`. Sexto reads its copy from `~/.config/small-apps/viandas-sexto-token` on lomos-local.
- `VIANDAS_WEBHOOK_URL` and `VIANDAS_WEBHOOK_KEY`: the "Viandas Tottis: Listo webhook" routine and its sender key, both copied from the Grok Bot routine panel. The webhook is skipped until both are set.

## Sexto's API

Every call needs `Authorization: Bearer $VIANDAS_SEXTO_TOKEN`. A wrong token gets a 404.

### Publish the menu (Sundays at 9:00)

`PUT /api/viandas-sexto` with `{ "menu": { ... } }`. Sending the same week again replaces its menu.

```json
{
  "schema": 1,
  "week": "2026-10-19",
  "source": "https://tottis.enviandate.com/",
  "pricePerVianda": 380,
  "cupos": { "available": 4, "expires": "2026-12-18" },
  "cuponeras": [{ "size": 5, "price": 1800 }, { "size": 10, "price": 3500 }],
  "days": [
    { "date": "2026-10-19", "cutoff": "2026-10-18T22:00:00-03:00", "suggested": "lun-2", "dishes": [
      { "id": "lun-1", "name": "Pastel de pollo con puré de calabaza y boniato" },
      { "id": "lun-2", "name": "Pollo al curry con arroz" },
      { "id": "lun-3", "name": "Ensalada mediterránea", "detail": "mix de verdes, …" },
      { "id": "lun-4", "name": "Omelette caprese con quinoa y verduras al horno", "veggie": true }
    ] }
  ]
}
```

- `week` is the Monday of the week, and `cutoff` is the last moment that day can still be ordered.
- `suggested` is Sexto's pick. The page uses it when the user has never picked any of that day's dishes.
- `cupos.available` is what's left in the Tottis account. `expires` is optional.
- The page shows the newest week's menu until its last day has passed.

### Webhook: the user pressed Listo

The app sends `POST $VIANDAS_WEBHOOK_URL` with `Authorization: Bearer $VIANDAS_WEBHOOK_KEY`. The header is set by
`WEBHOOK_KEY_HEADER` / `webhookKeyValue` at the top of `api/_lib/viandas.js`.

```json
{
  "event": "viandas.listo",
  "week": "2026-10-19",
  "sentAt": "2026-10-18T14:00:00.000Z",
  "resend": false,
  "days": [
    { "date": "2026-10-19", "skipped": false, "dish": { "id": "lun-2", "name": "Pollo al curry con arroz" }, "address": "casa", "addressLabel": "Casa" },
    { "date": "2026-10-20", "skipped": true }
  ],
  "plan": { "count": 6, "have": 4, "used": 4, "rest": 2, "buy": { "size": 5, "price": 1800 }, "pay": 1800, "left": 3 }
}
```

- `days` lists every day of the menu, in order.
- `plan` is the app's estimate: use the existing cupos first, then buy the smallest cuponera that covers the rest.
- `resend` is `true` when the user changed picks they had already sent. Days whose cutoff has passed keep what was sent before.
- Sending again also clears `order.json`, so Sexto should rebuild the cart from the latest webhook.

### Report the order's progress

`PUT /api/viandas-sexto` with `{ "order": { "week": "2026-10-19", "status": "awaiting_payment", "total": 1800, "note": "…" } }`.

| `status` | What the page shows |
|---|---|
| `cart` | Sexto is loading the cart |
| `awaiting_payment` | The amount (`total`); the user transfers and sends Sexto the receipt |
| `confirmed` | The order is confirmed; the user can't change it anymore |

`note` is optional and is shown under the summary.

### Read a week

`GET /api/viandas-sexto?week=2026-10-19` returns `{ menu, choices, order }`. `choices` is `null` until the user presses Listo,
which is how the Sunday 16:00 reminder check can tell whether they have.
