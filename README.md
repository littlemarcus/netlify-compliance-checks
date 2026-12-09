# Netlify compliance checks

Block changes that fail WCAG 2.1 AA (pa11y) or required security-header checks.

## Option 1: CI gate (recommended, works with Next.js)

`ci-gate/` runs the checks in GitHub Actions against each Deploy Preview, so it covers server-rendered pages and headers set at runtime. `ruleset.json` is an org ruleset that requires the workflow on repos with the custom property `compliance=required`. Replace `YOUR_ORG` and set `NETLIFY_AUTH_TOKEN` (secret) and `NETLIFY_SITE_ID` (variable).

## Option 2: build plugin (static sites only)

`netlify/plugins/compliance-checks` runs after the build and before publish. If a check fails, the deploy is not published. Settings are in `netlify.toml`. `.github/CODEOWNERS` makes the plugin and its config require security review.

Not for SSR frameworks such as Next.js: it only sees HTML files and `netlify.toml`/`_headers` rules at build time. Use the CI gate instead.

```bash
npm install
netlify build --offline
```

To see a failing build, copy `examples/failing-page.html` into `site/`.

## Note

Automated checks find only part of all accessibility issues. They do not replace a manual audit.
