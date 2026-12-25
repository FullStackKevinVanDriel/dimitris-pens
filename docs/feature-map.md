# Feature map

What the shop does, the files behind it, and the test that covers it. The format is described in claude-config's `docs/feature-maps.md`. Every test named here is a step in `smoke/test.js` unless it says otherwise.

## Storefront

| Feature | Files | Covered by |
| --- | --- | --- |
| Pens and categories shown from the database | `server/catalog.js`, `server/db.js`, `server/public/shop.js`, `server/public/index.html`, `server/public/styles.css`, `migrations/*` | "browser: shop renders from API" |
| Cart and checkout | `server/public/cart.js`, `server/public/payments.js` | "browser: cart + checkout + mock pay", "browser: decline path keeps cart" |
| Order totals: prices, tax, shipping, stock | `server/orders.js`, `server/settings.js` | "api: order creates, decrements inventory, server-side totals", "api: insufficient stock -> 409, no partial decrement" |
| Mock payment | `server/orders.js`, `server/public/payments.js` | "api: mock payment success + decline" |
| Contact form | `server/app.js`, `server/public/app.js`, `server/public/index.html` | "api: contact form stores the message, validates input" |
| Email sign-up | `server/app.js`, `server/public/app.js`, `server/public/index.html` | "api: mailing-list sign-up dedupes and welcomes once" |
| Where to find us (shows) | `server/public/index.html` | none |
| Shipping, returns and privacy pages | `server/public/shipping.html`, `server/public/returns.html`, `server/public/privacy.html` | none |
| Custom and corporate orders page | `server/public/corporate.html` | none |
| Keyboard use of dialogs | `server/public/app.js`, `server/public/index.html` | "a11y: keyboard focus in dialogs" |

## Admin

| Feature | Files | Covered by |
| --- | --- | --- |
| Admin login and session | `server/auth.js`, `server/password.js`, `scripts/hash-password.js` | "security: admin endpoints require login", "browser: admin requires password", "browser: logout" |
| Add, edit and delete pens, with photos | `server/catalog.js`, `server/public/admin.js` | "api: product CRUD", "security: image uploads are validated", "browser: admin add/edit/price/rearrange/delete pen" |
| Drag pens into order | `server/catalog.js`, `server/public/shop.js`, `server/public/styles.css` | "api: product reorder", "browser: admin drags pens to reorder them (#60)", "browser: phone - drag with a finger past the top of the screen (#60)" |
| Categories | `server/catalog.js`, `server/public/admin.js` | "api: category CRUD + duplicate guard", "browser: admin category add/delete" |
| Site text, colors, tax and shipping settings | `server/settings.js`, `server/app.js`, `server/public/admin-settings.js` | "settings: public/private split, validation, update", "browser: site settings change page text + theme" |
| Orders: ship, deliver, cancel and restock | `server/orders.js`, `server/public/admin.js` | "orders admin: list, filter, ship, deliver, cancel + restock", "browser: admin orders page — ship an order" |
| Sales summary | `server/orders.js`, `server/public/admin.js` | "admin: sales summary by model and month (#95)" |
| Email outbox and retry | `server/email.js`, `server/app.js`, `server/public/admin.js` | "email: shipping alert + confirmation sent through Resend", "email: provider outage doesn't block the order; retry from Outbox", "browser: admin outbox lists the alert" |
| Feedback opened as GitHub issues | `server/feedback.js`, `server/app.js`, `server/public/admin.js` | "admin feedback: creates a GitHub issue, mirrors its status (#40)", "browser: admin feedback panel (#40)" |

## Data and background jobs

| Feature | Files | Covered by |
| --- | --- | --- |
| Customer details encrypted at rest | `server/crypto.js`, `server/orders.js`, `server/messages.js` | "security: customer PII encrypted at rest" |
| Database migrations | `migrations/*`, `scripts/migrate.js` | "migrations: fresh database", "migrations: adopt a database built by the old boot-time schema" |
| Previews never use the production database | `server/db-url.js`, `scripts/vercel-build.js` | "preview database: previews never touch the production database (#24)" |
| Daily cleanup job | `server/app.js`, `server/auth.js`, `vercel.json` | "housekeeping: favicon + daily cleanup job" |
| First-time setup | `scripts/setup.js`, `scripts/prompt.js` | none |
| Pull request rules check | `scripts/pr-rules.sh`, `.github/workflows/ci.yml` | none |
