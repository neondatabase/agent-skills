# Contributing

Thanks for contributing to the Neon Agent Skills!

## Source of truth

The top-level `skills/` directory is the source of truth. It is consumed four different ways:

- The root [`plugin.json`](plugin.json) and [`mcp.json`](mcp.json) make the repository root a portable [Agent Plugins v1](https://agent-plugins.org/specification) package that reads `skills/` in place. No vendoring, no sync step.
- The root [`kimi.plugin.json`](kimi.plugin.json) makes the repository installable as a Kimi Code plugin, also reading `skills/` in place. It declares the Neon MCP Server inline, because Kimi does not read the root `mcp.json`.
- The `pi` block in [`package.json`](package.json) points [Pi](https://pi.dev) at `skills/`, also in place. Pi installs this repo from git, so it tracks `main` like the others.
- Plugin folders under `plugins/` ship **real copies** of the skill directories they expose (not symlinks — Cursor and Claude silently drop symlinks that escape the plugin root when a plugin is installed from git).

Which skills each plugin vendors is declared in the `PLUGIN_SKILLS` map in [`scripts/sync-plugin-skills.mjs`](scripts/sync-plugin-skills.mjs). A value of `"*"` means "all skills under `skills/`", so new skills are vendored automatically without editing the map; you can also list specific skill names instead. To regenerate the copies after editing a skill or the map:

```bash
npm run sync:plugins
```

The MiniMax plugin in [`plugins/minimax/`](plugins/minimax/) is the one exception to "new skills ship automatically": its manifest lists each skill by path, so when you add or remove a skill, also add or remove its `skills/<name>/SKILL.md` entry in [`plugins/minimax/.minimax-plugin/plugin.json`](plugins/minimax/.minimax-plugin/plugin.json). The pre-commit hook and `npm run validate:minimax-plugin` (part of `validate:ci`) fail until the list matches.

A git pre-commit hook (installed via the `prepare` script when you run `npm install`) runs this automatically and stages the result, so you never have to copy skills by hand. CI runs `npm run validate:plugin-skills` (part of `validate:ci`) to fail the build if the vendored copies drift from the source or if any symlink sneaks back into a plugin.

Some skill `references/` files are generated from the Neon website docs by [`scripts/sync-skill-docs.mjs`](scripts/sync-skill-docs.mjs), whose `SKILL_DOCS` map lists them. Don't edit them by hand: change the docs, then regenerate from a local website checkout and re-vendor:

```bash
npm run sync:docs -- --website ../website
npm run sync:plugins
```

`npm run validate:skill-docs` (part of `validate:ci`) fails if a generated file no longer matches the hash in its header. The script is local-only until the docs launch; a neon.com source and a scheduled refresh are follow-ups.

The npm package also ships `postgres-best-practices` from [neondatabase/postgres-skills](https://github.com/neondatabase/postgres-skills) under `vendor/github.com/neondatabase/postgres-skills/`. It sits outside `skills/`, so the plugins, Pi, and the skills CLI don't install it (AGENTS.md explains the path). [`scripts/sync-postgres-skills.mjs`](scripts/sync-postgres-skills.mjs) copies it from one upstream commit and records that commit and a sha256 of the files in `source.json`. Don't edit the copy. Upstream changes arrive only when you re-vendor and then release (see Releasing):

```bash
npm run sync:postgres-skills                   # latest postgres-skills main
npm run sync:postgres-skills -- --ref <sha>    # or a full 40-character commit
```

`npm run validate:postgres-skills` (part of `validate:ci`) fails if the vendored files no longer match the recorded hash.

## Releasing

`package.json` holds the plugin version, and the manifests that declare one — the root `plugin.json` and `kimi.plugin.json`, both `marketplace.json` catalogs, and each plugin's client manifest — are generated from it. Bump it and commit:

```bash
npm version patch --no-git-tag-version   # or minor / major
git commit -am "Release the accumulated skill changes"
```

The same pre-commit hook runs `npm run sync:versions` and stages the rewritten manifests, so it only works once `npm install` has installed the hook. Don't edit those version fields by hand; the hook overwrites them from `package.json`. `npm run validate:versions` guards the invariant in CI, and `npm run sync:versions` is the fix when it fails. See `AGENTS.md` for the full field list and how `package-lock.json` fits in.

## Keep downstream marketplaces in sync

The Neon skills are also published as plugins in external marketplaces that **vendor their own copies** of the skill files. Changes here do **not** propagate automatically. Whenever you add or change a skill, open a PR in each downstream marketplace to mirror the change:

| Marketplace | Repo | Neon plugin / skill path | Our fork |
| --- | --- | --- | --- |
| OpenAI | [`openai/plugins`](https://github.com/openai/plugins) | `plugins/neon-postgres/` | `andrelandgraf/plugins` |
| Grok (xAI) | [`xai-org/plugin-marketplace`](https://github.com/xai-org/plugin-marketplace) | `external_plugins/neon/` | `andrelandgraf/plugin-marketplace` |
| JetBrains | [`JetBrains/skills`](https://github.com/JetBrains/skills) | Top-level skill dirs (e.g. `neon/`, `neon-postgres/`) | — |

Each marketplace has its own packaging and validation steps — follow that repo's contributing guide when opening the mirror PR. For JetBrains, copy each skill directory from `skills/` into a flat top-level directory in their catalog (include any `references/`), keep `metadata.source` pointing back here, and optionally add a README table row.

Regenerated docs references count as a skill change: after `npm run sync:docs`, mirror the updated `references/` files to every marketplace above.

## Validation

Before opening a PR here, run:

```bash
npm ci --ignore-scripts
npm run validate:ci
```

This runs `npm run validate:agent-plugin` for the root Agent Plugins v1 package, `npm run validate:antigravity-plugin` and `npm run validate:minimax-plugin` for the Antigravity and MiniMax packages, plugin manifest validation under `plugins/`, `npm run validate:versions` to confirm every manifest matches the version in `package.json`, skill validation (`skills-ref` on every directory under `skills/`), the skill reference-graph check, `npm run validate:skill-docs` for the docs-generated references, and `npm run validate:postgres-skills` for the vendored postgres-skills copy. See `AGENTS.md` for the full CI/CD picture and the paired **neon-for-agent-platforms** repo.

The Agent Plugins manifest schema is closed, so none of `skills`, `mcpServers`, `hooks`, or `logo` may appear in the root `plugin.json`. MCP servers are declared in the root `mcp.json` and skills are discovered from the root `skills/`; `hooks` and `logo` are client-only and belong in the packaging under `plugins/`. `AGENTS.md` lists the full set of allowed fields.

## Dependency pinning

Every dependency is pinned to an exact version — no `^`, no `~`, no `latest`, and no unpinned `npx` invocations. `.npmrc` sets `save-exact=true`, so `npm install <pkg>` writes the exact version for you. Dependabot proposes the bumps; take them as PRs rather than widening a range.

The same rule covers GitHub Actions, which are pinned to a full commit SHA with the version in a trailing comment:

```yaml
uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683 # v4.2.2
```

`package-lock.json` must resolve tarballs from `https://registry.npmjs.org`. If your machine installs through a corporate npm mirror, check the diff before committing — a lockfile that points at a private host fails `npm ci` for everyone else and blocks Dependabot.
