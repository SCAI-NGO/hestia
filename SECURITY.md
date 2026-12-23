# Security policy

**Hestia is not ready for real data.** There is no stable release, and no independent security audit has taken place, only [our own](docs/audits/2026-12-23-before-0.1.0-pre.1.md). Use synthetic data only.

## Reporting a vulnerability

Please report vulnerabilities privately, through GitHub's private vulnerability reporting (the repository's Security tab, "Report a vulnerability"). Please don't open a public issue or pull request for one.

A useful report names the version (`GET /healthz`), what an attacker needs, what they gain, and the steps or a test that shows it.

## Scope

The code in this repository. What the design does and doesn't protect against is in [the design](docs/hestia-v1-design.md), section 11; a limit described there is known, not a vulnerability.
