# Fruit Gateway

Local MCP gateway: `npx fruit-gateway`. One address for every agent, many accounts, encrypted logins, web UI. npm name `fruit-gateway`, repo `fruit-labs-org/fruit-gateway`, site gateway.fruitlabs.online.

- `src/core`: crypto, SQLite store, OAuth client, upstream connections, hub (what agents see), search, provider list.
- `src/server`: HTTP, admin API, OAuth server for agents. `src/cli`: commands, app settings, stdio bridge.
- `ui`: React + Vite + `@fruit-labs/design` tokens. `site`: static website (`node site/build.mjs`, preview `node site/serve.mjs`, port 4341).
- Build `npm run build`, types `npm run typecheck`, tests `npm test` (needs a build first; test files run in parallel).
- Node 22.13+ (`node:sqlite`). Everything is bundled; the package has no runtime dependencies.
- Data: `~/.fruit-gateway` (`FRUIT_GATEWAY_HOME`). In tests always set `FRUIT_GATEWAY_CLIENT_HOME` so real agent settings are never touched.
- The password is never stored, not even as a hash: it only unwraps the data key.
- A provider refusal is matched to the exact token that request used (`oauth.ts`), so refresh tokens are spent once.
- Copy: plain English, only claims that were tested.
- Site deploys go to the Fruit Labs Cloudflare account: check `npx wrangler@4 whoami` first.
