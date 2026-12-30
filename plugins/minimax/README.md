# Neon plugin for MiniMax

This plugin gives MiniMax Code (desktop) and MiniMax Agent (cloud) the Neon agent skills and the [Neon MCP Server](https://neon.com/docs/ai/neon-mcp-server), so your agent can build and manage a Neon backend: Lakebase Postgres, Auth, Realtime, Object Storage, Functions, the Data API, and AI Gateway.

## What's included

- `skills/`: the Neon agent skills. Each one is exposed as `neon:<skill-name>`, for example `neon:neon-postgres`.
- `neon.app.json`: connects the Neon MCP Server as a MiniMax App.

## Using it

After you install the plugin, connect your Neon account when MiniMax asks. You sign in to Neon in your browser and choose read-only or full access. Then ask the agent things like "List my Neon projects" or "Create a branch for this feature."

## Support

- Neon MCP Server docs: <https://neon.com/docs/ai/neon-mcp-server>
- Neon support: <https://neon.com/docs/introduction/support>
- Privacy policy: <https://neon.com/privacy-policy>
- Terms of service: <https://neon.com/platform-terms>

Generated from [neondatabase/agent-skills](https://github.com/neondatabase/agent-skills).
