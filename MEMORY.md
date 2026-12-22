# Where the work stands (2026-12-22)

Launched on 2026-12-22 except npm: the owner runs `npm login && npm publish --access public`.
- Site: https://gateway.fruitlabs.online, version d4bb31dc. Main site section: https://fruitlabs.online, version cc35fb90.
- Code: github.com/fruit-labs-org/fruit-gateway, branch main.

## Checked
- 58 automated tests; every screen walked in Chrome (light, dark, phone).
- Packed npm file installed and run on macOS, Windows and Linux (Node 22 container), with a real npx MCP. Auto-unlock works on macOS and Windows; Linux needs a desktop keyring.
- Claude Code made a real call through it. Codex not tried yet.
- Notion sign-in reaches Notion's page. No provider login has been completed yet. Atlassian sign-in unverified.

## Next steps
1. After npm publish: check the registry (a new package can wait about 15 minutes in review), then a clean `npx fruit-gateway` on a machine that never had it. Until then the site's install command does not work.
2. Trailer: `~/Movies/Motion/fruit-gateway-trailer` (see its MEMORY.md; voiceover waits for ElevenLabs credits).
3. Complete one real provider login (Notion or GitHub) and try Codex.

## Known limits
One admin. Elicitation and sampling are not forwarded. Older HTTP agents need a restart to see tool changes.
