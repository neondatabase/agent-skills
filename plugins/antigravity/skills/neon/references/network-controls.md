# IP Allow and Private Networking with other Neon services

IP Allow and Private Networking restrict Postgres connections only and protect no other service. In this table, a control is on when IP Allow covers the branch or the project blocks public connections.

| Service | With a control on |
| --- | --- |
| Postgres, including the serverless driver | Only allowed networks can connect. |
| Functions | Function URLs stay reachable from any network. Connections through `DATABASE_URL` fail, and Functions have no fixed outbound IP range to allowlist. |
| Managed Better Auth | Sign-in and JWKS requests return `403`, so an API that verifies its JWTs rejects users too. If IP Allow already covers every branch, enabling Auth fails with `412`. |
| Data API | Not supported. Requests from any network are still served, and with public connections blocked, Managed Better Auth tokens are rejected. |
| Realtime | Subscriptions fail to connect. |
| Object Storage, AI Gateway | Both keep working from any network. Credentials are the only access control. |

1. **Check the project before you enable a service or a control.** Run `neon projects get <project-id> --output json`. IP Allow is on when `settings.allowed_ips.ips` isn't empty, and `protected_branches_only: true` limits it to protected branches. Public access is blocked when `settings.block_public_connections` is `true`.
2. **Tell the user which services won't work and let them decide.** Never turn a control off or widen the allowlist to make a service work.
3. **Don't trust a test right after a change.** Open connections can keep a service working until the compute restarts.

Docs: [IP Allow](https://neon.com/docs/introduction/ip-allow.md), [Private Networking](https://neon.com/docs/guides/neon-private-networking.md)
