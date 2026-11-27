# Security Policy

## Supported versions

Unfol is an early prototype. Security fixes target the `main` branch until the project publishes supported releases. Include the affected commit when reporting an issue.

## Report a vulnerability

Email [Hemia](mailto:contacto@hemia.mx) with `Unfol security report` in the subject. If the repository offers **Report a vulnerability** on its [Security advisories page](https://github.com/hemia-labs/unfol/security/advisories), you can use that private channel as well.

Include the affected commit, a description of the issue and its impact, and enough information to reproduce it safely with synthetic data. Ask for a secure channel before sharing sensitive material. Keep vulnerability details out of public issues, pull requests, and discussions while maintainers investigate.

Maintainers will assess the report and coordinate remediation and disclosure with the reporter as appropriate. Use [GitHub Issues](https://github.com/hemia-labs/unfol/issues) for ordinary bugs.

## Integration boundary

Unfol validates specs and resolves them against the host's component and action registry. The host is responsible for authorization, input validation for privileged actions, and keeping credentials and sensitive data out of specs.
