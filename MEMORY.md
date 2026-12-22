# Where the work stands (2026-12-22)

Built and tested locally. Approved for launch on 2026-12-22. npm publish is run by the owner.

## Checked
- 58 automated tests; every screen walked in Chrome (light, dark, phone).
- Packed npm file installed and run on macOS, Windows and Linux (Node 22 container), with a real npx MCP. Auto-unlock works on macOS and Windows; Linux needs a desktop keyring.
- Claude Code made a real call through it. Codex not tried yet.
- Notion sign-in reaches Notion's page. No provider login has been completed yet. Atlassian sign-in unverified.

## Next steps
1. Security review done 2026-12-22: six findings, all fixed, one test each.
2. User previews: gateway, `site/` (4341), main site `../fruit-labs-online` (4321, also uncommitted).
3. After approval: GitHub repo fruit-labs-org/fruit-gateway, npm publish (needs the user's code), deploy both sites, check live.
4. Then the video with voiceover and the YouTube and Instagram thumbnails.

## Known limits
One admin. Elicitation and sampling are not forwarded. Older HTTP agents need a restart to see tool changes.
