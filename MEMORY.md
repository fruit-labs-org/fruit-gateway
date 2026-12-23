# Where the work stands (2026-12-22)

Launched on 2026-12-22. npm `fruit-gateway` 0.1.0 is live; a clean `npx` install from the registry started and served the UI on macOS.
- Site: https://gateway.fruitlabs.online, version d4bb31dc. Main site section: https://fruitlabs.online, version cc35fb90.
- Code: github.com/fruit-labs-org/fruit-gateway, branch main.

## Checked
- 58 automated tests; every screen walked in Chrome (light, dark, phone).
- Packed npm file installed and run on macOS, Windows and Linux (Node 22 container), with a real npx MCP. Auto-unlock works on macOS and Windows; Linux needs a desktop keyring.
- Claude Code made a real call through it. Codex not tried yet.
- Notion sign-in reaches Notion's page. No provider login has been completed yet. Atlassian sign-in unverified.

## Next steps
1. Next release: bump the version, update CHANGELOG, build, test; the owner runs `npm publish --access public`.
2. Trailer: `~/Movies/Motion/fruit-gateway-trailer` finished with voice and captions, waiting for review.
3. Complete one real provider login (Notion or GitHub) and try Codex.

## Known limits
One admin. Elicitation and sampling are not forwarded. Older HTTP agents need a restart to see tool changes.

## Log
- 2026-12-23: npm 0.1.2 published: secrets in program arguments and addresses are masked (`src/core/mask.ts`, shared by server and page). Fresh registry install starts on macOS. Site redeployed (Worker version 7e652c34) with `npx wrangler@4 deploy -c wrangler.jsonc`. Known limit: a secret with no recognisable name, prefix or shape stays visible.
- 2026-12-23: npm 0.1.1 published (web UI fixes); clean registry install checked on macOS. Site redeployed so the changelog shows it (Worker version 5714ccc6).
- 2026-12-23: Website fix pass. Web UI fixes (recovery code, saved secrets, phone menu) need npm 0.1.1. Secrets typed into program arguments or a URL were shown in clear (fixed in 0.1.2). Added `/changelog/` and `/changelog.json`, both built from CHANGELOG.md. Commit c0c6957, pushed and deployed (Worker version 52855318), checked live.
