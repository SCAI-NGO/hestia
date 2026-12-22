# Contributing

- **Sign off your commits** (`git commit -s`). This is the [Developer Certificate of Origin](https://developercertificate.org/): you confirm that you may contribute the code under the licence of the folder it lands in. There is no CLA.
- **Licences go by folder:** `apps/` and `tools/` are AGPL-3.0-only; `packages/`, `examples/` and `spikes/` are Apache-2.0. Every source file starts with its SPDX header. Never move code from the first group into the second. `pnpm licences` checks headers, licence files and dependencies.
- **Everything in the repository is British English.**
- `pnpm check` must pass. Tests come before the code they test.
- A lasting decision gets a record in [`docs/adr/`](docs/adr/README.md), in the same pull request.
- Synthetic data only, everywhere.
