# Security Policy

## Supported Versions

Security fixes are applied to the latest `main` branch and the most recent
release only.

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues,
discussions, or pull requests.**

Use [Private Vulnerability Reporting](https://github.com/rohrlaf/photobook-studio/security/advisories/new)
(the "Report a vulnerability" button on the repository's **Security** tab) so
the report stays private between you and the maintainer until a fix is ready.

Please include:

- the affected version or commit,
- steps to reproduce,
- the potential impact.

## Response

This project is maintained in spare time, so responses are best-effort:
expect an initial reply within a few weeks. Confirmed issues are fixed as
soon as practical and disclosed through a GitHub security advisory — credited
to you unless you prefer to remain anonymous.

## Scope

Photobook Studio is a local-first tool: the CLI, MCP server, and desktop app
operate on your own files and projects. By design, neither the CLI tools nor
the MCP server spawn processes from tool calls — they print `file://` URLs
instead of auto-opening browsers or editors, keeping the attack surface
minimal.
