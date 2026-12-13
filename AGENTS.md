# Working with HTMLX

If someone wants an app, start with [AI-GUIDE.md](AI-GUIDE.md). Run `node scripts/create.mjs inventory ../my-app` from this checkout with a new destination. Choose `shop` or `live` for those workflows. Keep the user's app separate from the framework. Use [the HTMLX skill](skills/htmlx/SKILL.md) for the full workflow.

## Changing the framework

- Use Node 22.12 or later. Run `npm ci` in this repository. The user of a generated app needs no npm install.
- The runtime starts in `src/htmlx.ts`. Declare directives in `src/attributes.ts`. Keep expressions declarative. Use native form semantics and safe text rendering. Treat server HTML as trusted code.
- Edit source, then run `npm run build`. Commit the generated files in `dist/` with their sources. The Node checker in `scripts/check.mjs` imports the runtime's vocabulary. Keep parser dependencies out of the browser.
- Run `npm test` with Chrome installed or set `CHROME` to a Chromium executable. Include a regression test for changed behavior. Test the served minified script. The demo server serves only files listed in `scripts/serve.mjs`.
- Check changed UI with keyboard input, accessible names, error and empty states, and fresh browser views at 320, 375, 768, 1024 and 1280 CSS pixels. Inspect screenshots at breakpoints. Check focus after a row moves or disappears.
- Update the [guide](GUIDE.md), the [AI guide](AI-GUIDE.md) and relevant examples together. Test exports in new directories. The offline skill uses the same starter files, runtime and checker as the checkout.
- Preserve the MIT notice in exports. Promotional files under `media/` have separate rights.
