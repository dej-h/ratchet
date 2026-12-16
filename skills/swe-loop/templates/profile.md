# Ratchet user profile

Optional. Copy to `~/.ratchet/profile.md` and keep only the sections you need.
`swe-loop` reads this file when it exists. Repository instructions and
explicit user direction in the conversation take precedence over it.

## Integration branches

Overrides for repositories whose integration branch is not their GitHub
default branch. One line per pattern.

- <repository name, glob, or owner/*>: <branch> (<why>)

## Grounding sources

Documentation sources or skills to prefer when a Phase 0 decision needs
external grounding, in order.

- <documentation skill, site, or MCP server>

## Protected cloud CLIs

Cloud or infrastructure CLIs whose mutating commands the loop must never run
(non-negotiable 3 already forbids mutating shared resources; this list makes
the commands explicit). Read-only and preview commands stay allowed.

- <cli>: <mutating subcommands> (preview with: <what-if/plan command>)
