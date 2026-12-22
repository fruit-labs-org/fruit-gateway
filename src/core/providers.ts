// The starting catalog. Every remote address was checked against the live server on 2026-12-22.
export interface ProviderInfo {
  id: string; name: string; about: string; color: string; docs?: string;
  transport: 'auto' | 'stdio'; url?: string; command?: string; args?: string[];
  auth: 'oauth' | 'none' | 'token'; hint?: string; ask?: { arg?: string; env?: string; label: string; hint?: string; secret?: boolean }[]; ownApp?: boolean;
}
export const PROVIDERS: ProviderInfo[] = [
  { id: 'github', name: 'GitHub', about: 'Repositories, issues and pull requests', color: 'grape', transport: 'auto', url: 'https://api.githubcopilot.com/mcp/', auth: 'token', docs: 'https://github.com/settings/personal-access-tokens', hint: 'Create a personal access token on GitHub and paste it here. Use one token per account.', ownApp: true },
  { id: 'notion', name: 'Notion', about: 'Pages, databases and comments', color: 'plum', transport: 'auto', url: 'https://mcp.notion.com/mcp', auth: 'oauth' },
  { id: 'linear', name: 'Linear', about: 'Issues, projects and cycles', color: 'blueberry', transport: 'auto', url: 'https://mcp.linear.app/mcp', auth: 'oauth' },
  { id: 'atlassian', name: 'Atlassian', about: 'Jira and Confluence', color: 'blueberry', transport: 'auto', url: 'https://mcp.atlassian.com/v1/mcp', auth: 'oauth' },
  { id: 'sentry', name: 'Sentry', about: 'Errors and performance issues', color: 'grape', transport: 'auto', url: 'https://mcp.sentry.dev/mcp', auth: 'oauth' },
  { id: 'supabase', name: 'Supabase', about: 'Projects, tables and SQL', color: 'lime', transport: 'auto', url: 'https://mcp.supabase.com/mcp', auth: 'oauth' },
  { id: 'neon', name: 'Neon', about: 'Serverless Postgres', color: 'kiwi', transport: 'auto', url: 'https://mcp.neon.tech/mcp', auth: 'oauth' },
  { id: 'vercel', name: 'Vercel', about: 'Projects, deployments and logs', color: 'grape', transport: 'auto', url: 'https://mcp.vercel.com', auth: 'oauth' },
  { id: 'cloudflare', name: 'Cloudflare', about: 'Workers, DNS and storage', color: 'tangerine', transport: 'auto', url: 'https://mcp.cloudflare.com/mcp', auth: 'oauth' },
  { id: 'stripe', name: 'Stripe', about: 'Customers, payments and invoices', color: 'grape', transport: 'auto', url: 'https://mcp.stripe.com', auth: 'oauth' },
  { id: 'figma', name: 'Figma', about: 'Designs, variables and components', color: 'cherry', transport: 'auto', url: 'https://mcp.figma.com/mcp', auth: 'oauth', hint: 'Figma only accepts apps it has approved, so sign-in may be refused.' },
  { id: 'canva', name: 'Canva', about: 'Find and create designs', color: 'kiwi', transport: 'auto', url: 'https://mcp.canva.com/mcp', auth: 'oauth' },
  { id: 'airtable', name: 'Airtable', about: 'Bases, tables and records', color: 'tangerine', transport: 'auto', url: 'https://mcp.airtable.com/mcp', auth: 'oauth' },
  { id: 'intercom', name: 'Intercom', about: 'Conversations and contacts', color: 'blueberry', transport: 'auto', url: 'https://mcp.intercom.com/mcp', auth: 'oauth' },
  { id: 'webflow', name: 'Webflow', about: 'Sites, pages and CMS', color: 'blueberry', transport: 'auto', url: 'https://mcp.webflow.com/mcp', auth: 'oauth' },
  { id: 'posthog', name: 'PostHog', about: 'Product analytics and flags', color: 'tangerine', transport: 'auto', url: 'https://mcp.posthog.com/mcp', auth: 'oauth' },
  { id: 'huggingface', name: 'Hugging Face', about: 'Models, datasets and Spaces', color: 'tangerine', transport: 'auto', url: 'https://huggingface.co/mcp', auth: 'none' },
  { id: 'context7', name: 'Context7', about: 'Current docs for code libraries', color: 'lime', transport: 'auto', url: 'https://mcp.context7.com/mcp', auth: 'none' },
  { id: 'deepwiki', name: 'DeepWiki', about: 'Ask questions about public repositories', color: 'kiwi', transport: 'auto', url: 'https://mcp.deepwiki.com/mcp', auth: 'none' },
  { id: 'microsoft-learn', name: 'Microsoft Learn', about: 'Official Microsoft documentation', color: 'blueberry', transport: 'auto', url: 'https://learn.microsoft.com/api/mcp', auth: 'none' },
  { id: 'exa', name: 'Exa', about: 'Web search made for AI', color: 'blueberry', transport: 'auto', url: 'https://mcp.exa.ai/mcp', auth: 'none' },
  { id: 'filesystem', name: 'Files', about: 'Read and edit one folder on this computer', color: 'tangerine', transport: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem'], auth: 'none', ask: [{ arg: 'folder', label: 'Folder', hint: 'Full path. Agents can only reach files inside it.' }] },
  { id: 'playwright', name: 'Playwright', about: 'Drive a real browser', color: 'lime', transport: 'stdio', command: 'npx', args: ['-y', '@playwright/mcp@latest'], auth: 'none' },
  { id: 'chrome-devtools', name: 'Chrome DevTools', about: 'Inspect and debug pages in Chrome', color: 'cherry', transport: 'stdio', command: 'npx', args: ['-y', 'chrome-devtools-mcp@latest'], auth: 'none' },
  { id: 'memory', name: 'Memory', about: 'A small local knowledge graph', color: 'plum', transport: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-memory'], auth: 'none' },
];
export const providerFor = (url?: string, args: string[] = []): string => {
  let host = '';
  try { host = url ? new URL(url).host : ''; } catch { /* not a URL */ }
  return PROVIDERS.find((p) => (p.url && host && new URL(p.url).host === host) || (p.args && args.some((a) => a.replace(/@latest$/, '') === p.args!.at(-1)!.replace(/@latest$/, ''))))?.id ?? 'custom';
};
