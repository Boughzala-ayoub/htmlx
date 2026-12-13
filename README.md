# HTMLX

Build interactive pages with HTML attributes and CSS. One small JavaScript file handles state, form input, and live updates from your server. You can use the built script in a plain HTML page without writing application JavaScript.

[![Watch HTMLX update a coffee order in two browser windows.](media/cover.png)](media/htmlx.mp4)

[70-second demo (MP4)](media/htmlx.mp4) · [Transcript](media/transcript.md) · [CDN](#load-htmlx-from-a-cdn) · [MCP server](#connect-an-mcp-client) · [Developer guide](GUIDE.md)

## Install with npm

Use Node.js 22.12 or newer. Run these commands from a project folder to install [htmlx-kit](https://www.npmjs.com/package/htmlx-kit), create a stock tracker and check its markup.

```sh
npm install htmlx-kit
npx --no -- htmlx create inventory my-stock
npx --no -- htmlx check --page my-stock/index.html
```

Open `my-stock/index.html`. Run `npx --no -- htmlx --version` to check the installed version. The bare `--` passes flags through to the local `htmlx` command. The npm package named `htmlx` belongs to a different project.

For a plain HTML file, [use the CDN](#load-htmlx-from-a-cdn) or copy [the browser script](dist/htmlx.min.js). For a browser bundle, add `import "htmlx-kit"` to the client entry point. TypeScript picks up the types for `window.HTMLX` automatically. In Node, the same import leaves the server environment untouched. Call the [browser API](GUIDE.md#browser-integration) only on the client.

You can also download the [0.13.1 npm archive](https://github.com/Boughzala-ayoub/htmlx/releases/download/v0.13.1/htmlx-kit-0.13.1.tgz) from GitHub.

## Build with AI

Give a coding assistant with repository access a task like this one.

> Use https://github.com/Boughzala-ayoub/htmlx and read AI-GUIDE.md. Build a stock tracker for my stationery shop. Let me search by name and flag products with two units or fewer. Save edits in this browser. Test keyboard access, phone layout and reload, then tell me how to open it.

You can also attach the [AI guide](AI-GUIDE.md) and [browser script](dist/htmlx.min.js) to a chat. The [agent index](llms.txt) links to plain-text sources.

### Start a project

From a copy of this repository, use Node.js 22.12 or newer. These commands work offline without installing packages. Pick a new directory so the generator can keep existing files intact.

```sh
node scripts/create.mjs inventory ../my-stock
node dist/check.mjs --page ../my-stock/index.html
```

Open `../my-stock/index.html`. Edit the HTML and CSS there. Each starter includes a small [keyboard focus helper](starters/focus.js) for controls that disappear or become disabled. The checker reports common directive and scope mistakes with line numbers. Add `--json` for machine-readable results. Test the running page too.

| Starter | What you get | How to run the exported project |
| --- | --- | --- |
| [inventory](starters/inventory.html) | Add, find, count and remove products | Open `index.html` |
| [shop](starters/shop.html) | A local basket with prices and totals | Open `index.html` |
| [live](starters/live.html) | A shared order board and sample API | Run `node server.mjs` in the new folder and open the printed URL twice |

Substitute `shop` or `live` for `inventory` in the command. The first two use browser storage when available. The live server forgets orders when it restarts.

### Install the skill

[Download the HTMLX skill (ZIP)](https://raw.githubusercontent.com/Boughzala-ayoub/htmlx/main/dist/htmlx-skill.zip) and extract it. You can also export the [same skill](skills/htmlx/SKILL.md) from the repository into a new folder named `htmlx`.

```sh
node scripts/create.mjs skill ../my-skills/htmlx
```

Copy the whole `htmlx` folder into your assistant's skills directory, then ask it to use HTMLX. The folder includes the guide, starter generator, runtime and checker. Agents working on the framework itself can follow [AGENTS.md](AGENTS.md).

### Connect an MCP client

After [installing the package](#install-with-npm), point a client that supports local stdio servers at the installed CLI. Replace the example path with an absolute path on your computer. Windows paths can use forward slashes such as `C:/projects/shop/node_modules/htmlx-kit/bin/htmlx.mjs`.

```json
{
  "mcpServers": {
    "htmlx": {
      "command": "node",
      "args": ["/absolute/path/to/node_modules/htmlx-kit/bin/htmlx.mjs", "mcp"]
    }
  }
}
```

The default server reads the bundled documentation and examples and checks HTML supplied by the client. To let it create new projects, append `"--root", "/absolute/path/to/workspace"` to `args`. Choose an existing directory. The server refuses to replace files or folders. [MCP tools and examples](GUIDE.md#use-the-mcp-server)

## Try it without installing anything

Open [counter.html](counter.html) in a browser from your local copy of the repository. The counter works offline.

To build your own, put [htmlx.min.js](dist/htmlx.min.js) beside a new file called `cups.html`. Paste this into the file and open it.

```html
<!doctype html>
<html lang="en">
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Coffee counter</title>
  <script src="htmlx.min.js" defer></script>

  <section x-state="cups" x-value="1">
    Cups: <output x-text="cups"></output>
    <button x-increment="cups">Add a cup</button>
  </section>
</html>
```

Click **Add a cup** twice. The count goes from 1 to 3. Copy the whole section and the second counter starts at 1. Each button finds the nearest `cups` declaration, so the two counters work independently.

## Why use HTMLX?

The button declares what it changes. The output declares what it displays. You can move both into a server template, style them with your existing CSS, and ship the page without writing a click handler or running a build.

That same pattern works for a list of orders. The server returns JSON, `x-as` gives the result a name, and `x-for` creates one row per drink.

```html
<section x-get="/api/orders" x-as="orders"
         x-sse="/api/orders/events" x-sse-event="orders"
         x-poll="5000">
  <p x-for="order in orders" x-key="order.id">
    <span x-text="order.customer"></span> · <strong x-text="order.drink"></strong>
  </p>
</section>
```

The [demo server](scripts/orders.mjs) sends an `orders` event after a change. Each visible page fetches the latest list. If the stream drops, the page checks every five seconds until it reconnects.

## Load HTMLX from a CDN

Paste this tag into the head of a page. The version and integrity hash go together. Update both when upgrading.

```html
<script defer src="https://cdn.jsdelivr.net/gh/Boughzala-ayoub/htmlx@v0.13.1/dist/htmlx.min.js"
        integrity="sha384-YVm/HC1cGssYZQ5SUIvIhUZJ+u85MiDGChOR+xsGh3nQZxIYn0+pyKxLfZYPg9Ep"
        crossorigin="anonymous"></script>
```

For offline use, keep a local copy instead. The bundled demos serve their own script.

## Run the coffee queue

With Node.js 22.12 or newer, run this command from the repository root. It serves the included files without installing packages.

```sh
node scripts/serve.mjs
```

Open the [coffee queue](http://127.0.0.1:4173/coffee.html) in two windows. Click **Mark ready** on Sara's flat white in one window. Watch it appear under **Ready for pickup** in the other. Restarting the server restores the four sample orders.

![Ticket 41 leaves Making in the first window and appears under Ready for pickup in the second.](media/queue.gif)

Each window shows the full board. The clip zooms in on one column in each window.

## Explore the examples

| What to try | Source | Guide |
| --- | --- | --- |
| Add an item, check it off, and remove it | [Packing list](index.html) | [Lists](GUIDE.md#lists) |
| Search for `said` to find Sidi Bou Saïd | [Print shop](catalog.html) | [Search and sort](GUIDE.md#search-filter-and-sort) |
| Add six cans to trigger a discount | [Soda shop](cart.html) | [Calculations](GUIDE.md#calculations) |
| Edit a recipient and flip one card | [Postcard studio](components.html) | [Components and slots](GUIDE.md#components) |
| [Search for a record](http://127.0.0.1:4173/requests.html) and queue a track | [Record queue](requests.html) | [JSON and HTML responses](GUIDE.md#requests) |
| [Simulate a failed save](http://127.0.0.1:4173/member.html) and watch the previous card return | [Postcard club](member.html) | [Optimistic saves](GUIDE.md#optimistic-saves) |
| [Plan a trip](http://127.0.0.1:4173/trails) and use Back to revisit a trail | [Trail planner](trails.html) | [Routing and shared state](GUIDE.md#routing-and-shared-state) |

The first four examples open directly from disk. Keep the server running for the last three and the [live queue](http://127.0.0.1:4173/coffee.html).

## Where it fits

HTMLX works well for server-rendered pages, forms, dashboards, and small apps. The browser needs JavaScript enabled. You can use [the JavaScript API](GUIDE.md#browser-integration) for custom logic. HTMLX uses its own `x-*` attributes and is independent of htmx.

Render user content with `x-text`. Reserve `x-target` for trusted HTML from your own server. The fragment checks in HTMLX do not sanitize arbitrary HTML.

## Work on the runtime

The repository includes the built [readable](dist/htmlx.js) and [minified](dist/htmlx.min.js) scripts. The HTMLX 0.13.1 browser runtime is about 20 KiB with gzip. Installing `htmlx-kit` adds no other packages. The markup checker and MCP server ship as separate bundles that stay out of browser builds.

To rebuild the scripts and start the server, run these commands from the repository root.

```sh
npm ci
npm start
```

Run `npm test` to check TypeScript, rebuild the scripts, and exercise the served bundle in headless Chrome. Set `CHROME` to the path of a Chromium executable if needed. See [development and benchmarks](GUIDE.md#develop-htmlx) for a tour of the source files and performance tests.

## License

The [MIT license](LICENSE) covers the HTMLX code, starters and documentation. Keep the copyright and license notice with copies. The [promotional media](media/README.md) is excluded. The checker includes its third-party notices. Generated projects put the HTMLX notice in `LICENSE-htmlx.txt` so you can choose your own license for your app.
