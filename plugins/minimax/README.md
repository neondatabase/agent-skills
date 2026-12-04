# Neon plugin for MiniMax

This plugin gives MiniMax Code (desktop) and MiniMax Agent (cloud) the Neon agent skills and the [Neon MCP Server](https://neon.com/docs/ai/neon-mcp-server), so your agent can build and manage a Neon backend: Lakebase Postgres, Auth, Realtime, Object Storage, Functions, the Data API, and AI Gateway.

## What's included

- `.minimax-plugin/plugin.json`: the MiniMax Plugin manifest.
- `neon.app.json`: the reference to the Neon MCP Server, integrated as a MiniMax App. It holds only the provider key that MiniMax confirms. MiniMax stores the connection and sign-in settings, so none of them live in this package.
- `skills/`: the Neon agent skills. Each one is exposed as `neon:<skill-name>`, for example `neon:neon-postgres`.
- `icon.png` and `icon-dark.png`: the Neon logomark.

## Using it

After you install the plugin, connect your Neon account when MiniMax asks. You sign in to Neon in your browser and choose read-only or full access. Then ask the agent things like "List my Neon projects" or "Create a branch for this feature."

## Support

- Neon MCP Server docs: <https://neon.com/docs/ai/neon-mcp-server>
- Neon support: <https://neon.com/docs/introduction/support>
- Privacy policy: <https://neon.com/privacy-policy>
- Terms of service: <https://neon.com/platform-terms>

## Source

The `skills/` directory is generated from [`skills/`](https://github.com/neondatabase/agent-skills/tree/main/skills) at the repository root. Edit the skills there; the pre-commit hook runs `npm run sync:plugins` for you. When you add or remove a skill, also update the `skills` list in `.minimax-plugin/plugin.json`. `npm run validate:minimax-plugin` fails until the list matches. See the [repository README](https://github.com/neondatabase/agent-skills#readme) for details.
