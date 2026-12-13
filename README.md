# HTMLX

Build interactive pages with HTML attributes and CSS. One small JavaScript file handles state, form input, and live updates from your server. You can use the built script in a plain HTML page without writing application JavaScript.

[![Watch HTMLX update a coffee order in two browser windows.](media/cover.png)](media/htmlx.mp4)

[70-second demo (MP4)](media/htmlx.mp4) · [Transcript](media/transcript.md) · [Developer guide](GUIDE.md) · [Browser script](dist/htmlx.min.js)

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

The repository includes the built [readable](dist/htmlx.js) and [minified](dist/htmlx.min.js) scripts. HTMLX 0.11.0 has no runtime package dependencies. The minified script is about 20 KiB with gzip.

To rebuild the scripts and start the server, run these commands from the repository root.

```sh
npm ci
npm start
```

Run `npm test` to check TypeScript, rebuild the scripts, and exercise the served bundle in headless Chrome. Set `CHROME` to the path of a Chromium executable if needed. See [development and benchmarks](GUIDE.md#develop-htmlx) for a tour of the source files and performance tests.
