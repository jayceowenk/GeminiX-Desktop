# GeminiX accounts, Private Relay and Stripe

The desktop app remains usable with a Gemini BYOK key and no account. The separate service runs on Node.js 24 LTS or newer with SQLite. The desktop stores the account session and current relay key in the native keychain. The service stores password, refresh and relay secrets only as hashes. Only the server environment holds the Stripe secret key, webhook secret and relay Gemini key.

## Local setup

1. Run `npm ci` in the repository root.
2. Copy `server/.env.example` to `server/.env`. Generate a unique JWT secret with `node -p "require('node:crypto').randomBytes(32).toString('base64url')"`. Put the value in the private file.
3. Set `RELAY_GEMINI_API_KEY` using a separate Gemini API project. Adjust `RELAY_MODELS` to the models that key supports. The default SQLite database is created on the first server start.
4. Create the test mode prices below. Copy each Price ID into its mapped variable. Set the test secret and publishable keys. Enable the Customer Portal in the Stripe Dashboard and configure the intended subscription changes.
5. Run `stripe listen --forward-to 127.0.0.1:8787/api/billing/webhook` and copy the printed webhook signing secret to `STRIPE_WEBHOOK_SECRET`.
6. Run `npm run server:dev`, then `npm run tauri dev` in another terminal. Accept the GeminiX disclosure and open Billing.

## Stripe products and USD prices

Create one Product per row. For recurring rows set the interval to monthly. For Starter reuse its single Price ID regardless of promo date. For all other rows create both Prices.

| Product | Type | Standard | New Year 2027 | Variable prefix |
| --- | --- | ---: | ---: | --- |
| Starter | One-time | $9.99 | $9.99 | `STRIPE_PRICE_STARTER_PACK` |
| Builder | One-time | $19.98 | $15.99 | `STRIPE_PRICE_BUILDER_PACK` |
| Pro | One-time | $39.96 | $27.99 | `STRIPE_PRICE_PRO_PACK` |
| Studio | One-time | $99.90 | $59.99 | `STRIPE_PRICE_STUDIO_PACK` |
| Starter Monthly | Monthly | $8.99 | $8.99 | `STRIPE_PRICE_STARTER_MONTHLY` |
| Builder Monthly | Monthly | $16.99 | $13.99 | `STRIPE_PRICE_BUILDER_MONTHLY` |
| Pro Monthly | Monthly | $29.99 | $24.99 | `STRIPE_PRICE_PRO_MONTHLY` |
| Studio Monthly | Monthly | $69.99 | $54.99 | `STRIPE_PRICE_STUDIO_MONTHLY` |

Append `_STANDARD` or `_PROMO` to each prefix as applicable. With `NEW_YEAR_PROMO=true`, new checkouts use the promo through **January 31, 2027 at 23:59:59 UTC**. Existing subscriptions stay on the Stripe Price chosen at checkout until changed through Billing. Keep all continuing Price IDs configured so their renewals can be mapped. Builder, Pro and Studio can carry up to one monthly allowance into the next period. Starter resets on renewal. Prepaid credits are held separately.

## Test purchases

Select a pack while signed out. Create a test account and verify that checkout resumes. Pay in the embedded form using Stripe test card `4242 4242 4242 4242`, any future expiration and any valid-format CVC. Repeat in the system browser. The selected checkout must be confirmed by a signed webhook before the balance changes. The desktop claims the first relay key once and saves it in the keychain. Sign in on another device to manage keys. Studio can provision up to five keys. Other plans can rotate their single key to move it to another device. If the device misses that one-time response, rotate the key from Account. Check the Customer Portal and replay the same webhook to confirm that no duplicate credit is added. Use Stripe test clocks for renewal and rollover testing.

Test BYOK signed out, device key rotation, password change with session revocation, cancellation and a relay request with insufficient balance. The relay temporarily reserves credits based on input and maximum generation budget, then reconciles actual usage. When upstream starts a stream and usage metadata never arrives, the service retains the hold. The server stores relay usage credits and key use timestamps, and does not store prompt bodies. The desktop still stores conversation history locally. Google's upstream service processes submitted data under your configured Gemini API terms.

## Deployment

- Run one service process per SQLite database on persistent storage. Terminate TLS at a trusted proxy and configure request limits, backup and monitoring. Keep prompt bodies, credentials and headers out of proxy logs. The SQL data model can be migrated to Postgres when you need multiple writers.
- Set `PUBLIC_URL` to the deployed HTTPS service origin. Set `VITE_GEMINIX_ACCOUNT_URL` to that same origin when building the desktop. Run `node scripts/billing-config.mjs` followed by `npm run tauri build -- --config src-tauri/billing.json` from that environment. The overlay contains the exact HTTPS service origin for API and payment-frame requests. The separate checkout frame loads Stripe.js directly from Stripe and receives just the Checkout Session credentials.
- Use dedicated live API keys, live Price IDs, and a live webhook signing secret in the production server environment. Register `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `invoice.paid`, `customer.subscription.updated` and `customer.subscription.deleted`. Disable any test-only payment methods. Verify the Checkout iframe on the target webviews, browser fallback, webhook replay, renewal and billing portal with the deployment configuration. Check your Stripe Dashboard's applicable PCI requirements.
- Keep test and production SQLite databases, Stripe configuration and JWT secrets separate. Testing against real Stripe requires a configured test account. Never put secret keys in Vite variables or desktop build configuration.

## Provision the catalog and hosted service

With the appropriate merchant test key available to the server, run `npm run --silent billing:prices`. The command creates or reuses the eight products and their USD prices and prints only the Price ID assignments. Import those assignments into the service environment. For the live catalog, supply the live key in your secrets manager and run `npm run --silent billing:prices -- --live`. Configure the portal and signed webhook separately for each mode.

Build the service image from the repository root with `docker build -f server/Dockerfile -t geminix-relay .`. Run it behind your HTTPS ingress with a persistent volume mounted at `/data`, one replica, and the variables in `server/.env.example`. Set the GitHub repository variable `GEMINIX_ACCOUNT_URL` to the public service origin for packaged desktop clients. Without that variable, packages use the documented loopback service.

### GeminiX public desktop releases

The release uses `https://geminix.owensoftware.services`. Create a Cloudflare DNS record for **geminix** pointing to the service host's assigned hostname (CNAME) or public IP (A). Configure the same custom domain at the host and enable HTTPS. Set `PUBLIC_URL=https://geminix.owensoftware.services`, `BIND_ADDRESS=0.0.0.0`, `DATABASE_URL=file:/data/geminix.sqlite`, and a persistent disk mounted at `/data`. Check `https://geminix.owensoftware.services/healthz` for `{"ok":true}` and register `https://geminix.owensoftware.services/api/billing/webhook` in Stripe. Keep live sales disabled until a test-mode purchase and webhook delivery succeed on your deployment.

For a single Linux host, use the included Compose stack. Point the DNS record directly to the host, allow inbound TCP 80 and 443, and leave the Cloudflare record DNS-only for initial certificate issuance. Copy `server/.env.example` to `server/.env`, restrict it to the operator, and set the JWT secret. From the repository root run `docker compose up -d --build`. Caddy obtains and renews the certificate and streams requests to the private service. Compose sets the production URL, database location and app origins. It trusts one private proxy hop. Keep port 8787 internal. Back up the relay-data volume consistently using SQLite backup tooling or while the service is stopped. Preserve the Caddy volumes across restarts.

To set up a merchant test account later, add the Stripe and Gemini settings to `server/.env`, run `docker compose run --rm --no-deps relay node server/setup-prices.mjs`, save its Price ID assignments, and run `docker compose up -d` to apply them. Repeat in an isolated live database with live keys and explicit `--live` once testing is complete. Keep checkout disabled until the merchant webhook and upstream service are ready.
