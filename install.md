# Set up Fruit Gateway

Instructions for an AI agent. The user pasted a prompt that points here. Follow the steps in order.

Fruit Gateway is one local home for all of the user's MCP servers. It runs on their computer with `npx`, opens a web page for setup, and gives every AI agent one address: `http://127.0.0.1:4747/mcp`. It needs no account and no cloud service.

## Rules
- Never ask for, read or type the user's password, recovery code, setup code or access tokens. They enter those themselves, on the page, in their own browser.
- Show the plan in step 3 and wait for an OK before you change anything.
- On Windows PowerShell, write `npx.cmd` instead of `npx`.
- If a step fails, stop, show the exact error, and suggest a fix from "Troubleshooting".

## Steps
1. If you run in a cloud sandbox and cannot reach the user's own computer, stop. Ask them to paste the same prompt into an agent on their computer (Claude Code, Codex, Cursor, Gemini CLI, OpenCode and so on).
2. Check Node.js: `node --version` must be 22.13 or newer. If not, give the install command for their system and wait:
   - macOS: `brew install node`, or the installer from https://nodejs.org
   - Windows: `winget install OpenJS.NodeJS.LTS`
   - Linux: the LTS package from https://nodejs.org/en/download
3. Tell the user the plan in plain words, then ask for an OK:
   - start Fruit Gateway on this computer; its data is kept in `~/.fruit-gateway`
   - they choose a password on a page that opens in their browser
   - they add or import their MCPs, and connect their agents, on that page
4. Check whether it is already running: `npx -y fruit-gateway@latest status`. If it is, go to step 6.
5. Start it. It must keep running after your command ends, so ask the user to run this in a terminal window of their own and leave it open:
   ```
   npx -y fruit-gateway@latest
   ```
   If they want you to do it, start it as a background process and give them the "Open" link it prints.
6. Ask the user to finish the page: email, password, and saving the recovery code. Then check `http://127.0.0.1:4747/health` every few seconds until it says `"ready":true` and `"unlocked":true`. If the port is different, use the address from `status`.
7. Guide them on the page:
   - Connections, Import: brings in the MCPs their agents already use. The agents' own settings stay as they are.
   - Connections, Add MCP: a ready-made list, or any address or local program. To use two accounts of one provider, add it twice. For the second sign-in, copy the link and open it in a private window.
   - Agents: one click connects each app on this computer. A copy of the old settings is saved next to the file.
8. If you are not on the Agents page, add the address by hand. The user signs in to the gateway in the browser when asked:
   - Claude Code: `claude mcp add --transport http --scope user fruit-gateway http://127.0.0.1:4747/mcp`, then `/mcp` to sign in
   - Codex: `codex mcp add fruit-gateway --url http://127.0.0.1:4747/mcp`, then `codex mcp login fruit-gateway`
   - Any other agent: add `http://127.0.0.1:4747/mcp` as a Streamable HTTP server. If it cannot sign in with the browser, the user makes a key under Agents, Other agent, and puts it in the settings themselves.
9. If an MCP was imported, the agent now has it twice. Offer to remove the old entry from the agent's settings, and do it only after an OK.
10. Finish with short bullets:
    - which MCPs and agents are connected, and which still need a sign-in
    - restart the agents, or open a new session, to load the tools
    - the gateway must be running while agents use it; Ctrl+C stops it and every MCP it started
    - after a restart it asks for the password once; Settings has automatic unlock
    - to remove it: remove the agents on the Agents page, stop it, then `npx fruit-gateway reset`

## Troubleshooting
- `npx` not found: Node.js is missing, see step 2. Open a new terminal after installing.
- Windows says `running scripts is disabled`: use `npx.cmd`.
- The port is taken: `npx fruit-gateway --port 4748`, and use that port everywhere.
- The agent shows only `gateway_status`: the gateway is locked. The user opens the page and enters their password.
- No tools after connecting: restart the agent fully. In Claude Code, `/mcp` shows the state.
