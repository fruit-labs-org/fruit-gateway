# Fruit Gateway

**One home for all your MCP servers, on your own computer.** Connect every account once, choose what each AI agent can use, and keep the logins encrypted on your machine.

```
npx fruit-gateway
```

Or let your agent do it. Paste this into Claude Code, Codex, Cursor or any agent on your computer:

```
Set up Fruit Gateway on this computer.
Read https://gateway.fruitlabs.online/install.md and follow it exactly.
Show me the plan and wait for my OK. I will type passwords myself.
```

Needs Node.js 22.13 or newer. The page opens by itself: choose an email and password (both stay on your computer), add your MCPs, connect your agents. Ctrl+C stops the gateway and every MCP it started.

## What you get

- **Every kind of MCP**: local programs (stdio), Streamable HTTP and SSE, with old and new protocol versions.
- **Many accounts of the same provider**: tools are named by account, like `github_work__create_issue` and `github_home__create_issue`.
- **One sign-in for all agents**: OAuth, access tokens or custom headers. Tokens renew themselves.
- **Profiles**: which accounts and tools each agent can use.
- **Search mode**: agents see two tools (`find_tools`, `call_tool`) instead of hundreds.
- **One-click connect** for Claude Code, Codex, Cursor, Claude Desktop, VS Code, OpenCode, Gemini CLI, Windsurf, Antigravity, Cline, Zed and LM Studio, with a backup next to their settings file.
- **Activity, health, change alerts, encrypted backups**, and your own name, logo and colour.

## Connect an agent by hand

The address is `http://127.0.0.1:4747/mcp`. Agents that support OAuth can sign in with the browser. Others use a key from the Agents page as `Authorization: Bearer <key>`. Apps that only start local programs run `npx -y fruit-gateway connect` with `FRUIT_GATEWAY_KEY` set.

## Security

- Secrets are encrypted with AES-256-GCM. The key is wrapped by your password (scrypt) and by a recovery code; neither is stored.
- It listens on 127.0.0.1 only, checks the Host and Origin of every request, and slows down password guessing.
- No tracking and no Fruit Labs server.
- Local MCPs run with your permissions. Only add ones you trust.
- Everything secret in `~/.fruit-gateway` is encrypted. Your agents' own settings files, and the backup beside each, are plain text as before.
- Agents keep their gateway key in their own settings file, in plain text. Remove an agent to cancel its key.
- Lose both the password and the recovery code, and the logins cannot be recovered.

## On a server

```
docker build -t fruit-gateway .
docker run -d --name fruit-gateway --restart unless-stopped \
  -p 127.0.0.1:4747:4747 -v fruit-gateway:/data \
  -e FRUIT_GATEWAY_PUBLIC_URL=https://mcp.example.com \
  -e FRUIT_GATEWAY_TRUST_PROXY=1 \
  -e FRUIT_GATEWAY_UNLOCK_KEY="a long random secret" \
  fruit-gateway
```

Put an HTTPS proxy in front and keep the original host name. `FRUIT_GATEWAY_TRUST_PROXY=1` needs a proxy that adds the visitor's address to `X-Forwarded-For`: Caddy and Traefik do, nginx needs `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`. Leave it out if port 4747 can be reached without the proxy. `docker logs fruit-gateway` shows the code for the first setup.

## Limits today

One admin, no teams. MCPs cannot ask the user a question during a call (elicitation) through the gateway yet.

## Develop

`npm install`, `npm run dev`, `npm test` (after `npm run build`). MIT licence, by [Fruit Labs](https://fruitlabs.online).
