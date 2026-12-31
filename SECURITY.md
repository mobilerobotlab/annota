# Security policy

Annota is designed to run on your own computer and listens on `127.0.0.1` by default. It has no user
accounts or authentication of its own. **Do not expose it to a network you do not trust.** If you need remote
access, put it behind a reverse proxy with authentication and add the host name to `ALLOWED_HOSTS`.

What the tool protects against:

- other websites in your browser calling the local API (Host/Origin checks against DNS rebinding and CSRF)
- archive entries that try to write outside the extraction folder (zip-slip)
- exports that try to write outside the chosen folder

What it stores:

- Google OAuth tokens and the OAuth client in `<data dir>/secrets/`. They are never synced to Drive.
- Your name and e-mail from the profile, written into project records so that a team can see who changed what.

## Reporting a vulnerability

Please do not open a public issue. Use GitHub's *Report a vulnerability* (private security advisory) on the
repository, with steps to reproduce. You will get an answer within a few days.
