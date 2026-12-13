---
name: htmlx
description: Build, adapt, debug and test accessible HTMLX apps with x-* attributes and CSS. Use when a user asks for HTMLX, a local inventory or shopping basket using HTMLX, or a live HTMLX form or order board.
---

# Build an HTMLX app

Work in the user's project. Preserve their data and unrelated files.

Find the kit root by looking for `scripts/create.mjs` and `AI-GUIDE.md` beside this file or two levels above it in a checkout. If you have only this file, get the [offline kit](https://raw.githubusercontent.com/Boughzala-ayoub/htmlx/main/dist/htmlx-skill.zip) or [the repository](https://github.com/Boughzala-ayoub/htmlx) and use a fresh folder. Resolve paths from the kit root before changing directories.

1. Identify who needs to see changes. A local list or basket can use `x-persist`. Multiple devices need an API. Clarify missing requirements that affect storage, privacy or actual transactions. Describe any demo data and limits.
2. Read `AI-GUIDE.md` at the kit root. For a new project, use Node 22.12+ to run `node scripts/create.mjs inventory /path/to/new-app` there. Substitute `shop` for a basket or `live` for shared orders. Use a new directory. For an existing app, copy `dist/htmlx.min.js` and the MIT notice into an appropriate location and include the script once with `defer`. Do not overwrite an existing license.
3. Adapt the markup, styles and data to the request. Use the nearest ancestor for state. Initialize writable fields. Bind a label to every control and give repeated buttons distinct names. Keep meaningful status text available to assistive technology. Use a stable row key only when the data supplies one.
4. Run `node dist/check.mjs --page --json /path/to/new-app/index.html` from the kit root for each standalone app. Omit `--page` for fragments or renamed bundles. Fix reported errors. An empty array means the static checks passed. Verify the actual app too.
5. Open the local starters directly or run `node server.mjs` in an exported live project. Test the user's main task with keyboard and pointer, including invalid input, empty results and reload. Check mobile and desktop widths, focus, accessible names, contrast and console warnings. Use a second window for shared state. If a tool is unavailable, say which checks remain unverified.
6. Deliver the working files, how to open them, what saves where, and the verification results. Do not describe the demo server as durable storage or the sample basket as payment processing.

## Minimal pattern

The starters include `focus.js`. Keep `tabindex="-1"` on rows and named regions so the helper can recover keyboard focus. See `AI-GUIDE.md` for the selectors, request statuses, storage limits and sample server contract. Use `GUIDE.md` for detailed syntax.

With the runtime beside the page, this is a working scoped counter.

```html
<script src="htmlx.min.js" defer></script>
<main x-state="count" x-value="0">
  <p>In stock <output x-text="count"></output></p>
  <button type="button" x-increment="count">Receive one</button>
</main>
```

Use HTMLX syntax. `x-state` declares a name, `x-value` sets its initial value and `x-model` edits it. Do not invent `x-data`, `hx-get`, inline JavaScript expressions or npm install commands. Put user content in `x-text`. Reserve `x-target` for trusted same-origin HTML. Never store credentials or payment details in browser state.
