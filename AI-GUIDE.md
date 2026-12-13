# Build with HTMLX 0.13.1

HTMLX needs one deferred browser script. The starters also load an optional keyboard helper. The [full reference](GUIDE.md) is available offline. Its links to individual demos and source files use the [full checkout](https://github.com/Boughzala-ayoub/htmlx).

## Choose a starting point

With [the npm package](https://github.com/Boughzala-ayoub/htmlx#install-with-npm) installed, run `npx --no -- htmlx create shop my-shop` and `npx --no -- htmlx check --page --json my-shop/index.html`. Use the installed package `htmlx-kit`. The registry name `htmlx` belongs to another project.

If the client exposes HTMLX over MCP, try `htmlx_docs` with `{"query":"fetch JSON"}` or a directive like `x-get`. Use `htmlx_starter` for example files and `htmlx_check` for markup. When the server owner enables `htmlx_create`, it can create a new project under the chosen workspace. See [the MCP reference](GUIDE.md#use-the-mcp-server).

For bundled apps, put `import "htmlx-kit"` in client code. TypeScript knows the types for `window.HTMLX`. Only call browser methods on the client. In Node the package root loads without starting a runtime.

From the repository or exported skill root, use Node 22.12 or newer. Choose one command and a new destination directory. The generator refuses existing directories. It works offline without npm.

| Command | What to open | What it saves |
| --- | --- | --- |
| `node scripts/create.mjs inventory ../stock` | `../stock/index.html` | Products and stock counts in this browser |
| `node scripts/create.mjs shop ../shop` | `../shop/index.html` | A basket in this browser, with no checkout |
| `node scripts/create.mjs live ../orders` | Run `node server.mjs` inside `../orders` and open the printed URL twice | Orders in server memory until restart |

For an existing site, copy `dist/htmlx.min.js` and the MIT notice from `LICENSE`. Keep the site's own license. Adjust the script URL to match the copied file. You can also open `starters/inventory.html` or `starters/shop.html` directly. For a shared board, generate the live project above.

The optional `starters/focus.js` helper comes with generated apps. Load it after HTMLX if adding it to another page. Give rows (`li` or `article`) and a named parent (`section`, `form` or `main`) `tabindex="-1"`. If a focused control disappears, becomes hidden or is disabled, the helper tries the other enabled button in `.stepper`, then the row, its neighbors and the parent. Keep controls that filter a list outside the affected rows.

## A complete local example

Save as `index.html` beside `htmlx.min.js`. Add the same item twice, check one, then reload. The two rows are independent.

```html
<!doctype html>
<html lang="en">
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Shopping list</title>
  <script src="htmlx.min.js" defer></script>
  <main x-state="items" x-value="[]" x-persist="groceries-v1">
    <h1>Shopping list</h1>
    <form x-state="draft" x-value='{"name":"","done":false}' x-on="submit"
          x-append="items" x-from="draft" x-reset-after="draft">
      <label>Item <input required pattern=".*\S.*" x-model="draft.name"></label>
      <button>Add item</button>
    </form>
    <p role="status">Items <span x-text="items.length"></span></p>
    <ul>
      <li x-for="item in items">
        <label><input type="checkbox" x-model="item.done"> <span x-text="item.name"></span></label>
      </li>
    </ul>
  </main>
</html>
```

## Bind data

- Declare one `x-state="name"` per element. Nest scopes for more names. Bindings use the nearest declaration. Put list and condition inputs above the element carrying `x-for` or `x-if`.
- `x-value` parses JSON, falls back to text and defaults to zero when omitted. Use `x-value=""` for empty text. Initialize every editable field. Paths use dots, such as `draft.name`. Array and string lengths are read-only.
- Use `x-text` on a dedicated span. It replaces all child content. Use `x-model` for input, textarea and select. Checkboxes write booleans. Number inputs write a number or null. Use native labels, constraints and submit buttons. Add `x-validate` for an action that must validate its form outside normal submission.
- For editable counts, bind a number input to a temporary draft. Commit with `x-on="submit" x-set="item.qty" x-from="draft.qty"` on the form. A cleared number input writes null immediately, which can blank a sum and persist an invalid count. Use `required min="0" step="1"` on the input. Test both clearing it and entering zero.
- `x-persist="stock-v1"` saves the whole declaration in local storage. Use `session:stock-v1` for session storage. Choose a different key per app and data shape. Browser policy can block storage, especially for files opened from disk. Test reload on a stable HTTP origin. Never persist secrets.
- `x-store="cart"` exposes `store.cart` to descendants across component boundaries. Place it above the router to retain it across views.

## Change and display values

- Use one action per element. `x-increment`, `x-decrement`, `x-toggle` and `x-reset` take a writable path. For `x-set` or `x-append`, supply either `x-from="draft"` or `x-to="true"`. An append can use `x-reset-after="draft"`. Use `x-remove="item"` inside its own row.
- Local actions default to click. Set `x-on="submit"` on forms. Other events include `input`, `change` and `dblclick`. `x-watch="filters.q, filters.type"` runs a local action when inputs change. Keep watched fields separate from writes.
- Conditions accept a path, `!open`, or one comparison with a JSON literal such as `qty > 0` or `x-show='status == "ready"'`. Use `x-show` to hide, `x-if` to unmount, `x-when` to guard an action and `x-class="low: qty <= 2"` for styling. Use `x-disabled`, `x-required` and `x-readonly` for native controls.
- Use `x-attr="aria-expanded: open, title: item.name"` for allowed attributes. Use `x-src` on images and `x-href` on anchors. Give images meaningful alt text or an empty alt for decoration.
- Use `x-calc="sum(books, cents * qty) / 100"` with `x-format="currency" x-currency="USD" x-locale="en-US"` for a price. Other formats are `number`, `percent` and `date` for calendar strings. Use `x-precision="2"` for two decimal places on numeric output. A named `x-calc` with `x-as` creates a read-only result for descendants.

Other calculation functions are `abs`, `floor`, `ceil`, `round`, and two-argument `min` and `max`. Write `{unit-price}` for a hyphenated name. Invalid numeric inputs produce a blank display or a named result of null.

## Lists, components and navigation

- Use `x-for="item in items"`. For server IDs, add `x-key="item.id"`. Omit keys if duplicates are possible. Inside a row, edit `item.qty` directly. Put a conditional inside the row. Explicit loop, conditional and route templates need one root without its own structural directive.
- Add `x-filter="name, sku" x-query="search"` to the loop. `x-where="category: selected"` tests equality. `x-sort="-qty"` sorts by descending quantity. Use `x-sort="{order}"` to read the rule from a select bound to `order`. A blank value restores source order. `x-count="hits"` writes to a separate numeric field. Use row field names in these rules, without the alias prefix.
- Define a component with `<template x-component="card">`. Mount with `x-use="card"`. Supply literal JSON through `x-props` or read-only state through `x-bind="item: product"`. Project caller markup with `<slot>`. Use `x-emit="pick" x-from="item"` and handle with `x-on="htmlx:pick" x-set="choice" x-from="$event"`.
- Put `<template x-route="/items/:id" x-title="Item">` directly inside `x-router`. Read `route.params.id`, `route.query` and `route.hash`. Use `x-link="/items/{item.id}"` on anchors and `x-replace` to replace history. Configure the server to return the page for direct links.

## Shared data

Use an API when people share changes. The live starter binds to this demo contract.

```html
<section x-get="/api/orders" x-as="orders" x-sse="/api/orders/events"
         x-sse-event="orders" x-poll="5000">
  <div role="alert"><p x-error hidden>Orders unavailable. <button x-reload>Retry</button></p></div>
  <p x-empty hidden>No orders yet.</p>
  <p x-for="ticket in orders" x-key="ticket.id" x-text="ticket.drink"></p>
</section>
```

- JSON responses need a JSON content type. A new bare `x-as` name starts at an empty list on that element. To share output with siblings, declare the destination on an ancestor. Use `x-pick="data.orders"` to extract a nested field. For search, use `x-get="/api/search?q={term}" x-watch="term" x-delay="250"`. `x-timeout` is in milliseconds.
- Use `x-post`, `x-put`, `x-patch` or `x-delete` for writes. Name form fields or send JSON with `x-body="draft"`. A preview needs an existing writable `x-as` destination. Bare `x-optimistic` uses `x-body`, `x-optimistic="{draft}"` reads state and `x-optimistic='""'` previews an empty string. Keep the trigger mounted while saving.
- Place `x-loading`, `x-success`, `x-error`, `x-empty`, `x-cancel` and GET-only `x-reload` inside their request. Each SSE notification asks the GET to refresh. Polling provides fallback. Pausing with `x-cancel` stops live reads until `x-reload`.
- Style the request element using `data-request` (loading, success, error, empty) and `data-live` (connecting, live, polling, retrying, paused, error). Keep live region containers mounted, including when the text inside them is hidden.
- In an exported live app, `orders.mjs` accepts URL-encoded form fields. Update its allowed drinks alongside the form options. If you switch to JSON, update the parser too. Register new public files and their content types in the `files` map in `server.mjs`.
- Render untrusted values with `x-text`. Use `x-target` and `x-swap` only for trusted same-origin HTML. The demo server uses memory and listens on loopback. A deployed service needs its own persistence, authentication, authorization and input validation.

## Check the handoff

Add `--page` for a standalone starter. It checks for exactly one script named `htmlx.min.js` or `htmlx.js` and local component definitions. Omit it for snippets, renamed bundles or components loaded later. Verify script paths in a browser. The checker never requests the files.

Run `node dist/check.mjs --json ../stock/index.html` from the kit root. Multiple paths are accepted. Exit 0 means no static findings, 1 means diagnostics, 2 means usage or file failure. Omit `--json` for human-readable locations. The checker parses HTML without executing scripts or contacting endpoints. It checks directive names, common combinations, loop syntax, formula syntax and many state references. Test computed values, loaded data, component props, dynamic markup, backend behavior and accessibility in the browser. Isolated snippets may lack their surrounding scope.

Open the actual output with a fresh browser. Check the console, keyboard order, visible focus, accessible names, empty and error states, mobile layout and saved data after reload. Test shared changes in two windows. Tell the user how to launch the app and where the data lives.
