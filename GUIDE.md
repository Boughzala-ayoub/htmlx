# HTMLX developer guide

[Project overview](README.md) · [Run the demos](README.md#run-the-coffee-queue) · [Live updates](#live-updates) · [Watch state changes](#watch-state-changes) · [Optimistic saves](#optimistic-saves)

[Start with one file](#try-it-in-one-file) · [State](#state-and-form-controls) · [Lists](#lists) · [Search and sort](#search-filter-and-sort) · [Actions](#actions) · [Calculations](#calculations) · [Formatting](#formatting) · [HTML attributes](#html-attributes) · [Classes](#conditional-classes) · [Persistence](#persistent-state) · [Validation](#form-validation) · [Components](#components) · [HTTP](#requests) · [Routing](#routing-and-shared-state) · [Troubleshooting](#troubleshooting) · [Benchmarks](#measure-performance)

## Try it in one file

Copy [dist/htmlx.min.js](dist/htmlx.min.js) beside an HTML file and paste in the following example. Type an item and press Enter. Removing the last item brings the empty message back.

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Quick list</title>
    <script src="htmlx.min.js" defer></script>
  </head>
  <body>
    <main x-state="items" x-value="[]">
      <form x-state="draft" x-value=""
            x-on="submit" x-when="draft"
            x-append="items" x-from="draft" x-reset-after="draft">
        <label>New item <input x-model="draft" required></label>
        <button>Add</button>
      </form>

      <p x-if="!items.length">Your list is empty.</p>
      <ul>
        <li x-for="item in items">
          <span x-text="item"></span>
          <button type="button" x-remove="item">Remove</button>
        </li>
      </ul>
      <button type="button" x-show="items.length" x-reset="items">Clear list</button>
    </main>
  </body>
</html>
```

## State and form controls

`x-state` declares one value on an element. Nested scopes can add a name or shadow an outer name. A binding starts at its own element and walks up to the nearest matching declaration. Names are case-sensitive and start with an ASCII letter or underscore. Subsequent characters can include digits and hyphens.

`x-value` accepts JSON, including arrays and objects. Other input stays plain text. Omitting it gives you zero. Use `x-value=""` for empty text and `x-value='"42"'` for a string of digits. When a form edits an object, declare each field in its initializer.

```html
<section x-state="guest" x-value='{"name":"Aya","confirmed":false}'>
  <label>Name <input x-model="guest.name"></label>
  <label><input type="checkbox" x-model="guest.confirmed"> Confirm attendance</label>
  <p x-show="guest.confirmed">Welcome, <span x-text="guest.name"></span>!</p>
</section>
```

`x-text` replaces the contents of its element with plain text. Null and missing values display as empty text. Use a dedicated span or output. `x-model` initializes a control from state, writes edits back, and updates the control if the value changes elsewhere.

| Control | State value |
| --- | --- |
| Text, textarea, dates and similar inputs | String |
| Number and range | Number, or null for an empty number field |
| Checkbox | Boolean |
| Radio and single select | String, number or boolean, depending on the model |
| Multiple select | Array of choices, using the element type of a nonempty, uniform list |

For numeric choices, initialize the model with a number, such as `x-value="1"`. For boolean choices use `true` and `false` as option values. To keep a numeric ID as text, use a quoted JSON string such as `x-value='"001"'`. A multiple select with an empty model uses its initial list to infer the type. If that list is also empty, selected values are strings.

Give radios in the same group the same HTML `name`. Use different names for independent groups. File inputs work in multipart forms but cannot use `x-model`. Use `x-reset` to reset state.

## Conditions

| Attribute | What happens when the condition is false |
| --- | --- |
| `x-show="open"` | Hides an HTML or SVG element while keeping local state and form values. When shown, an initial inline `display: none` is cleared. |
| `x-if="open"` | Removes the element and releases its bindings. The next true value creates a fresh copy. |
| `x-when="count > 0"` | Skips the element's action. |

Conditions accept a path, a negated path such as `!items.length`, or a comparison against a JSON literal. Use `==` and `!=` for equality without type conversion. Use `<`, `<=`, `>` and `>=` for numbers. For example, `x-show='status == "ready"'` compares a string. Check `items.length` for an empty list. The list itself is truthy even when empty.

Paths read existing fields and the length of arrays or strings. Length is read-only. For comparisons involving arithmetic, give an `x-calc` result a name with `x-as` and test that name. HTMLX never executes attribute values as JavaScript.

## Lists

```html
<ul x-state="tasks" x-value='[{"id":1,"title":"Pack charger","done":false}]'>
  <li x-for="task in tasks" x-key="task.id">
    <label>
      <input type="checkbox" x-model="task.done">
      <span x-text="task.title"></span>
    </label>
    <button type="button" x-remove="task">Remove</button>
  </li>
</ul>
```

Editing `task.done` writes back to the corresponding object in `tasks`. When you omit `x-key`, HTMLX keeps each row's local state and reset value through edits, appends and removals. Two identical entries still count as separate rows.

If you replace or reorder the whole array, use a unique, stable string or number as `x-key` to carry each row's DOM and local state across replacements. A fresh array without explicit keys gets fresh rows. Duplicate or missing explicit keys clear the rendered rows and report a warning until the data is valid again.

HTMLX turns ordinary `x-if` and `x-for` elements into templates. You can also use `<template x-for="task in tasks">` or `<template x-if="open">` with one root element inside. Put the controlling state on an ancestor. To combine conditions with loops, place the conditional element inside the repeated row. HTMLX manages the generated nodes. Change the list to add or remove rows.

### Search, filter and sort

Add these attributes to the element or template that carries `x-for`. Search and sorting run in the browser. If `x-get` loaded the array, typing in the search box makes no further requests.

```html
<section x-state="prints" x-value='[
  {"id":1,"title":"Sidi Bou Saïd","country":"Tunisia","type":"Coast","price":24},
  {"id":2,"title":"Lisbon","country":"Portugal","type":"Cities","price":18}
]'>
  <div x-state="filters" x-value='{"q":"","type":"","sort":""}'>
    <label>Search <input type="search" x-model="filters.q"></label>
    <label>Collection
      <select x-model="filters.type">
        <option value="">All</option><option>Coast</option><option>Cities</option>
      </select>
    </label>
    <label>Order
      <select x-model="filters.sort">
        <option value="">Featured</option>
        <option value="price">Lowest price</option>
        <option value="-price">Highest price</option>
      </select>
    </label>
    <button type="button" x-reset="filters">Reset filters</button>
    <div x-state="hits">
      <p role="status">Matches <span x-text="hits"></span></p>
      <p x-show="!hits">Try another search.</p>
      <article x-for="art in prints" x-key="art.id"
               x-filter="title, country" x-query="filters.q"
               x-where="type: filters.type" x-sort="{filters.sort}" x-count="hits">
        <b x-text="art.title"></b> $<span x-text="art.price"></span>
      </article>
    </div>
  </div>
</section>
```

| Attribute | How it works |
| --- | --- |
| `x-filter="title, country" x-query="filters.q"` | Show rows where any listed field contains the query. Search trims the query and ignores case and common Latin accents. Blank text matches all rows. |
| `x-where="type: filters.type, active: filters.active"` | Match every pair exactly, including its type. An empty string, `null` or a missing field on the filter object skips that test. Zero and `false` are valid filters. |
| `x-sort="price"` or `x-sort="-price"` | Sort ascending or descending. Numbers sort by value. Text uses the browser's natural order, so "Print 2" comes before "Print 10". Ties keep source order. Missing values come last. |
| `x-sort="{filters.sort}"` | Read the sort rule from state. A blank, null or missing sort value restores source order. |
| `x-count="hits"` | Write the number of matching rows into a separate writable numeric state. Give each list its own counter. |

Use row-relative paths such as `price.cents` in filter and sort rules. Use `.` for an array of plain strings or numbers. In the row itself, keep using the alias, as in `x-text="art.title"`.

Only the visible rows change order. Editing or removing a row updates the corresponding item in the original array. An item that stops matching loses its DOM and row-local state. Edits to the item and its original reset value survive. Keys must be unique across the entire source, including hidden rows.

## Actions

Use one action per element. The default event is `click`. Change it with `x-on`, which also accepts `dblclick`, `input`, `change` and `submit`. A bound submit action prevents normal navigation. Use `type="button"` on other buttons inside a form.

| Example | Effect |
| --- | --- |
| `x-increment="count"`, `x-decrement="count"` | Add or subtract one from a number. |
| `x-toggle="open"` | Flip a boolean. |
| `x-set="status" x-to="ready"` | Assign a literal using the same parsing rules as `x-value`. |
| `x-set="name" x-from="draft.name"` | Copy the current value of another field. |
| `x-append="items" x-from="draft"` | Add the current draft to an array. Use `x-to` for a literal instead. |
| `x-reset-after="draft"` | Restore the draft after a successful append. |
| `x-remove="item"` | Remove this row using the alias declared by `x-for`. |
| `x-reset="items"` | Restore the initial list. |

## Calculations

Use `x-calc` on an output to display a number. Add `x-as` to a container to give the result a read-only name on that element and its descendants. This keeps the container's contents intact. Here the total updates as you type. At six tickets the total turns green.

```css
.group-order { color: darkgreen; font-weight: bold }
```

```html
<section x-state="tickets" x-value="2" x-persist="tickets-v1">
  <label>Tickets <input type="number" min="0" x-model="tickets"></label>
  <div x-calc="tickets * 1250" x-as="cents">
    <p x-show="cents != null" x-class="group-order: tickets >= 6">
      Total $<output x-calc="cents / 100" x-precision="2"></output>
    </p>
    <p x-show="cents == null">Enter a quantity to see the total.</p>
  </div>
  <button type="button" x-reset="tickets">Reset</button>
</section>
```

Formulas read numeric state, row aliases, component props, stores and other named calculations. Keep prices in integer cents and divide for display. `x-precision` sets 0 to 20 decimal places on a displayed calculation. It does not change the stored number.

| Formula | What it does |
| --- | --- |
| `qty * price` | Multiply two values. |
| `(subtotal - discount) / 100` | Apply a discount before converting cents to dollars. |
| `max(0, 6 - count)` | Count how many more items are needed. |
| `sum(fees)` | Add the numbers in an array. An empty list gives zero. |
| `sum(store.mix, cents * qty)` | Multiply each row's price by its quantity and add the results. |

Use `+`, `-`, `*`, `/`, `%`, parentheses and unary signs. The available functions are `abs`, `ceil`, `floor`, `round`, two-argument `min` and `max`, and `sum`. In the second argument of `sum`, field paths belong to the current item. Nested sums are unsupported. Write `{unit-price}` for a path containing a hyphen, since `unit-price` means subtraction. The parser accepts up to 128 tokens.

Missing numeric fields, nonnumeric data, division by zero and numeric overflow produce an empty display or a named value of `null`. A later valid edit recalculates the result. Malformed formulas warn in the console. Put HTTP requests and calculations on separate elements so that each `x-as` has one meaning.

## Formatting

Use `x-format` with `x-text` or a displayed `x-calc`. The stored number stays available for arithmetic and sorting. This example starts at $24.00. Add a second print, then change the price format.

```html
<section x-state="item" x-value='{"id":"sidi","title":"Sidi Bou Saïd","price":24,"qty":1,"locale":"en-US"}'>
  <a x-href="prints/{item.id}.svg">
    <img x-src="prints/{item.id}.svg" x-attr="alt: item.title" width="120" height="150">
  </a>
  <label>USD price format
    <select x-model="item.locale">
      <option value="en-US">English (US)</option>
      <option value="fr-TN">Français (TN)</option>
    </select>
  </label>
  <button type="button" x-increment="item.qty" x-disabled="item.qty >= 2">Add one</button>
  <output x-calc="item.price * item.qty" x-format="currency"
          x-currency="USD" x-locale="{item.locale}"></output>
</section>
```

| Format | Input | Example with `x-locale="en-US"` |
| --- | --- | --- |
| `number` | A number such as `1234.5` | 1,234.5 |
| `currency` | An amount in major units such as `24` | $24.00 |
| `percent` | A fraction such as `0.25` | 25% |
| `date` | A calendar date such as `2028-02-29` | Feb 29, 2028 |

The locale defaults to the document language, then the browser language. Currency defaults to USD. Use a currency code such as `TND` to label an amount already in dinars. HTMLX does no currency conversion. Both options accept literal values and state paths in braces, such as `x-locale="{settings.locale}"` and `x-currency="{order.currency}"`.

Set `x-precision` to an integer from 0 to 20 to display that many fractional digits on a formatted number, percentage or price. Without it the browser uses the format's defaults. Invalid values render as empty text until a valid value arrives. Dates require a real calendar day in `YYYY-MM-DD` form and stay on that day across time zones.

## HTML attributes

| Binding | Effect |
| --- | --- |
| `<img x-src="user.avatar" x-attr="alt: user.name">` | Read the image URL and alternative text from state. |
| `<a x-href="/prints/{art.id}.svg">` | Encode the ID in a local link. Use `x-link` separately for client-side routing. |
| `x-attr="title: item.name, data-group: item.group, aria-expanded: open"` | Set several ordinary attributes. Both `false` and `0` become text. Null, missing or structured values remove the attribute. |
| `x-disabled="qty >= 10"` | Disable a button or supported form control at the quantity limit. |
| `x-required="delivery"` | Require an input, select or textarea when delivery is selected. |
| `x-readonly="locked"` | Make an input or textarea read-only when locked. |

The three form bindings use the same [conditions](#conditions) as `x-show`. The browser applies its native rules for each control type. Removing a binding or stopping HTMLX restores the authored attribute.

`x-src` works on images and `x-href` on anchors. Use a state path for a whole HTTP, HTTPS or relative URL. To build a local URL, start with the path and put each field in braces. HTMLX encodes the substitutions. A missing value or rejected URL removes the destination. Pages opened from disk can use relative files in their own folder and its subfolders. Use a separate anchor for `x-link`.

`x-attr` accepts `alt`, `title`, `placeholder`, `datetime`, `width`, `height`, `min`, `max`, `step`, `minlength`, `maxlength`, and `aria-*` and `data-*` names. HTMLX reserves `aria-current`, `aria-busy`, `data-request` and `data-live`. Use the dedicated bindings for classes, links, images and form flags.

## Conditional classes

Use `x-class="selected: item.active, bulk: item.qty >= 6"` for one or more comma-separated rules. Each class uses the same [condition syntax](#conditions) as `x-show`. HTMLX adds the class when the condition is true and removes it when false. Unrelated classes stay intact. Removing the binding restores the original presence of each managed class. HTML and SVG elements both work.

## Persistent state

Add `x-persist` to the element declaring `x-state` or `x-store`. HTMLX uses `localStorage` by default. Use the `session:` prefix for `sessionStorage`. HTMLX restores saved JSON before binding descendants, then saves the whole declaration when its value changes.

| Attribute on `x-store="cart"` | Storage area | Key |
| --- | --- | --- |
| `x-persist` | Local | `htmlx:cart` |
| `x-persist="basket-v1"` | Local | `htmlx:basket-v1` |
| `x-persist="session:basket-v1"` | Session | `htmlx:basket-v1` |

Local storage keeps edits across visits on the same origin. Session storage lasts for the tab's session. Use one owner per key. HTMLX reads a key on mount and does not synchronize live tabs. When the data layout changes, give it a new key.

Use `x-reset="store.cart"` to restore the authored `x-value` and remove the saved entry. Resetting a single field leaves the other edits intact. Removing `x-persist` stops future writes and leaves the saved entry in place. Switching keys loads the new key or starts from `x-value`. If storage is blocked, full or contains malformed JSON, HTMLX warns and keeps the page usable in memory.

Use persistence for small preferences and drafts. Keep secrets out of browser storage. The shop is a local demo. A real checkout should calculate prices and discounts on the server.

## Form validation

Normal submit buttons already check HTML constraints. Add `x-validate` to an action or request that runs on another event, such as a click on a preview button. In this example, try `alice` first, then `alice@example.org`. Preview copies a valid address. Save or Enter submits the form and copies the address into local state.

```html
<form x-state="draft" x-value='{"email":"","preview":"","saved":""}'
      x-on="submit" x-set="draft.saved" x-from="draft.email">
  <label>Email <input type="email" required x-model="draft.email"></label>
  <button type="button" x-validate x-set="draft.preview" x-from="draft.email">
    Preview
  </button>
  <button>Save</button>
  <p>Preview <output x-text="draft.preview"></output></p>
  <p>Saved <output x-text="draft.saved"></output></p>
</form>
```

HTMLX asks the browser to report invalid fields, including `required`, `pattern`, `min` and `max` violations. A failed check blocks the action or request. A control can belong to a form through `form="id"`. A missing form produces a warning and blocks the action. Use `novalidate` on the form or `formnovalidate` on the submitter to skip the check, for example when saving an unfinished draft. Validate incoming data on your server too.

## Components

Define a component once with `<template x-component="…">`. Put `x-use` on an ordinary element wherever you want an instance. In this example both cards read the same recipient. Each card can show its own note. Choosing a city updates the page through a bubbling event.

```html
<template x-component="card" x-props='{"city":"Kyoto"}'>
  <div x-state="open" x-value="false">
    <h2 x-text="city"></h2>
    <p>For <strong x-text="name"></strong></p>
    <slot name="badge">Postcard</slot>
    <button type="button" x-toggle="open">Toggle note</button>
    <p x-show="open" hidden><slot>Wish you were here.</slot></p>
    <button type="button" x-emit="choose" x-from="city">Choose</button>
  </div>
</template>

<main x-state="recipient" x-value="Sam">
  <label>Recipient <input x-model="recipient"></label>
  <section x-state="selected" x-value=""
           x-on="htmlx:choose" x-set="selected" x-from="$event">
    <article x-use="card" x-bind="name: recipient"></article>
    <article x-use="card" x-bind="name: recipient" x-props='{"city":"Lofoten"}'>
      <span slot="badge">Norway</span>
      The sky turned green over the fjord.
    </article>
    <p aria-live="polite">Selected city <strong x-text="selected"></strong></p>
  </section>
</main>
```

### Pass data into a component

| Markup | Meaning |
| --- | --- |
| `<template x-component="card" x-props='{"city":"Kyoto"}'>` | Give every card a default city. |
| `<article x-use="card" x-props='{"city":"Lofoten"}'>` | Override the default for this instance with literal JSON. |
| `x-bind="name: recipient, city: trip.city"` | Keep two props in sync with their source paths. Bindings take priority over literals. |
| `x-bind="item"` | Short for `x-bind="item: item"`. This also works with a row alias inside `x-for`. |

Use the prop name directly in the template, as in `x-text="name"`. Props are read-only, including nested fields and list items. For editable data, declare `x-state` inside the template or put the editor in a slot. Each copy of the template gets its own local state. Template bindings see that state and the props you pass in. Attributes on the `x-use` host still run in the surrounding scope.

Component names follow the same rules as state names. Use a unique name per document. Definitions can appear after the elements that use them. While a definition is missing, HTMLX leaves the host empty and keeps its supplied content inactive. Only content selected by a slot can start a request. Removing `x-use` restores the original children and binds them to the page.

HTMLX renders ordinary DOM, so your page's CSS applies inside components. Use classes for repeated elements and put any page-wide IDs outside the template.

### Supply content through slots

Direct children of the host fill the default `<slot>`. Mark a child with `slot="badge"` to place it in `<slot name="badge">` instead. A slot displays its fallback when no matching content is supplied. Whitespace between tags leaves the fallback intact.

Markup you supply keeps the caller's scope, so a slotted button can update the parent. Directives on the `<slot>` element and its fallback markup use the component's private scope. The same rule applies to request feedback and controls. For example, a reload button you supply through a slot reloads the surrounding page request, even when the component fetches its own data.

HTMLX clones the supplied markup when the component mounts. Use state bindings to update it afterward. Switching or removing a component releases its listeners and cancels its pending requests.

### Send data back to the page

`x-emit="choose"` dispatches a bubbling `htmlx:choose` event. Use `x-from="item"` to send a value or `x-to="42"` to send a literal. Omitting both sends `null`. A listener on the host or any ancestor can use `x-on="htmlx:choose"` with a normal action or a request.

For `x-set` and `x-append`, `x-from="$event"` reads the payload and `x-from="$event.id"` selects a field. To share a selection between siblings, let the parent store the event value and pass that state to the other instance with `x-bind`. The [postcard studio](components.html) uses this pattern for its selection bar.

## Requests

This example runs against the local demo server. Search sends a GET request such as `/api/tracks?q=Echo`. The server responds with an object containing a `results` array. The Add button sends one track as JSON and replaces the contents of `#queue` with the HTML in the response. The server includes a working remove button in each row.

```html
<form x-get="/api/tracks" x-as="tracks" x-pick="results"
      x-on="load input submit" x-delay="160">
  <label>Find a track <input name="q" type="search"></label>
  <button>Search</button>
  <p x-loading hidden>Searching… <button type="button" x-cancel>Cancel</button></p>
  <p x-error hidden>Search failed. <button type="button" x-reload>Retry</button></p>
  <p x-empty hidden>No matching tracks.</p>
  <ul>
    <li x-for="track in tracks" x-key="track.id">
      <span x-text="track.title"></span>
      <button type="button" x-post="/api/queue" x-body="track" x-target="#queue">Add</button>
    </li>
  </ul>
</form>
<section x-get="/api/queue" x-target="#queue">
  <h2>Up next</h2>
  <div id="queue" aria-live="polite"></div>
</section>
```

### Send a request

Choose one of `x-get`, `x-post`, `x-put`, `x-patch` or `x-delete`. Each takes a URL. Braces insert a URL-encoded state value, as in `x-patch="/api/tracks/{track.id}"`.

| Element | Default trigger |
| --- | --- |
| Form | Submit, including the clicked submit button |
| Link or button | Click |
| Text field, textarea or select | Change |
| Other elements | On binding for GET, on click for writes |

Override the trigger with `x-on`. Requests accept a space-separated list of `click`, `dblclick`, `input`, `change` and `submit`. GET also accepts `load`. Use `x-when` to check a condition before sending. A form with a custom trigger should include `submit` if HTMLX should handle Enter.

GET appends named form fields to the query string, including repeated names. Other methods send URL-encoded fields by default. Set `enctype` on the form or `formenctype` on the submit button to request `multipart/form-data` or `text/plain`. File entries automatically select multipart encoding. A request on an individual input sends just that control. To send JSON instead, use `x-body="draft"` on a write. HTMLX reads the current state or row and sets the JSON content type.

### Choose where the response goes

- `x-as="tracks"` writes JSON into an existing state value. If the name is new, HTMLX declares it on the request element and starts it at `[]`. To share a result between siblings, declare `x-state` on their common parent. For a dotted path such as `x-as="page.tracks"`, initialize the field first. Use `x-pick="data.results"` to extract one field from a nested response. The server must return `application/json` or a media type ending in `+json`.
- `x-target="#queue"` selects the first match in the document. `x-target="this"` selects the request element. HTMLX binds new directives in the inserted fragment. Use a dedicated target so feedback and form controls survive the update.
- Omit both attributes when only the status matters. A `204` or `205` leaves the destination unchanged unless the swap is `delete`.

| `x-swap` | What changes |
| --- | --- |
| `innerHTML` (default) | Replaces the target's contents |
| `outerHTML` | Replaces the target itself |
| `afterbegin` / `beforeend` | Inserts inside the target at the start or end |
| `beforebegin` / `afterend` | Inserts next to the target, before or after it |
| `delete` / `none` | Removes the target or leaves it alone |

Use `x-target` only with **trusted HTML from your own server**. HTMLX requires same-origin `text/html` for fragments and rejects scripts, inline event handlers and embedded frames. These checks do not sanitize untrusted HTML. For user content, return JSON and display it with `x-text`. All writes stay on the page's origin. A cross-origin GET needs `x-as` and a server that allows CORS. HTMLX sends credentials and the `X-HTMLX-Request` header only to the page's origin.

### Show progress and handle failure

Inside a request, `x-loading`, `x-success`, `x-empty` and `x-error` show feedback for the nearest request. Use `hidden` to avoid a flash before startup. An empty array, an empty string, JSON `null` or an HTML fragment with no elements or visible text triggers `x-empty`. A non-2xx status, timeout, malformed response or missing `x-pick` field triggers `x-error` and leaves the previous result in place. Style the request itself with `[data-request="loading"]` or `[aria-busy="true"]`.

`x-delay` waits a number of milliseconds before sending. Typing again restarts the wait for a GET. `x-timeout` limits the request after that delay, with a default of 30,000 ms. Set it to `0` to disable the timeout. `x-reload` repeats the nearest GET using current fields. `x-cancel` stops a pending request. Canceling a write cannot undo work already performed by the server.

A newer request supersedes a pending GET for the same target, a nested or enclosing target, or an overlapping state path. For example, a request for `record.title` supersedes a read of `record` but can run alongside a read of `record.price`. While a write is pending, HTMLX ignores overlapping requests except watched and live GETs. Those wait for the write to finish and then read the latest parameters. You can cancel a waiting GET with `x-cancel`.

## Live updates

Add `x-sse` to an `x-get` when the server can tell you that something changed. In the [coffee queue](coffee.html), an `orders` event tells each visible board to fetch the latest list. The event body is ignored. The GET supplies the JSON for `x-as` or the trusted HTML for `x-target`.

```html
<section x-get="/api/orders" x-as="orders"
         x-sse="/api/orders/events" x-sse-event="orders" x-poll="5000">
  <p x-for="order in orders" x-key="order.id" x-text="order.drink"></p>
  <p x-error hidden>Could not refresh orders.</p>
  <button type="button" x-cancel>Pause</button>
  <button type="button" x-reload>Resume or refresh</button>
</section>
```

Serve the stream as `text/event-stream`. After saving each change, flush `event: orders\ndata: changed\n\n` with actual line breaks. Omit `x-sse-event` to listen for the default `message` event. Use a literal same-origin HTTP or HTTPS stream URL. Put changing parameters on the GET and use `x-watch` to refresh when they change.

- **Polling only.** Use `x-poll="5000"` alone to load immediately and wait five seconds after each request finishes, including failures. The interval must be a whole number of milliseconds from 100 to 2147483647.
- **Streaming.** HTMLX reads once when the connection opens and again on reconnect. If opening takes too long, the first read goes ahead within two seconds. Widgets on one page share a connection per stream URL. Each widget runs its own GET.
- **Both.** With `x-sse` and `x-poll`, polling covers a slow or disconnected stream. It stops when the stream opens. Without polling, the browser handles reconnects. Use `x-reload` to retry a stream the server closed permanently.

Messages during a pending GET queue one follow-up read. Live refreshes wait for conflicting reads and writes. They ask the browser to revalidate cached responses with the server. The usual `x-delay`, `x-timeout` and response checks apply. Live updates start automatically, even with explicit `x-on` triggers. Only GETs support these attributes.

Use `x-when` to pause while a condition is false. Hiding the tab or going offline also pauses updates and cancels pending reads. HTMLX fetches the latest result when the board becomes active again. An explicit `x-cancel` pauses the entire GET, including form submissions and watched edits, until `x-reload` reads the current fields. Put a separate GET on a different element if a search must keep working during a pause. Removing the last subscriber closes the stream.

Use `data-live` for the connection indicator. Its values are `connecting`, `live`, `polling`, `retrying`, `paused` and `error`. Use `data-request` or `x-error` for the GET result. A stream can stay connected even when a GET fails.

## Watch state changes

Use `x-watch` when a change can come from several places, such as a form, a reset button or the router. In this example, editing either filter returns the list to page one. Changing the page alone leaves the filters alone.

```html
<section x-state="filters" x-value='{"term":"","category":"","page":3}'>
  <input aria-label="Search" x-model="filters.term">
  <select aria-label="Category" x-model="filters.category">
    <option value="">All categories</option>
    <option value="print">Prints</option>
  </select>
  <span hidden x-watch="filters.term, filters.category"
        x-set="filters.page" x-to="1"></span>
  Page <output x-text="filters.page"></output>
</section>
```

A watched action runs on changes only. It replaces the default click, so leave off `x-on`. You can use `x-when` to guard the action or `x-emit` to tell a parent component. Changes made together in one synchronous operation schedule one run in a microtask. The action reads the latest values.

A watched GET starts on mount and runs again when a listed path changes. This handle check uses the [demo server](scripts/member.mjs). Type `club` for a taken handle.

```html
<section x-state="handle" x-value="lina">
  <input aria-label="Handle" x-model="handle">
  <div x-get="/api/handle?name={handle}" x-as="check" x-watch="handle" x-delay="240">
    <span x-loading hidden>Checking…</span>
    <span x-success hidden x-text="check.message"></span>
    <span x-error hidden>Check failed. <button x-reload>Retry</button></span>
  </div>
</section>
```

- An edit cancels the previous GET immediately. `x-delay` restarts the wait before sending. `x-cancel` also clears a queued check.
- Set `x-on` on a GET to choose additional events explicitly. For example, `x-on="submit"` handles submit and watched changes, skipping the first load. Include `load` to keep it. A watched form listens for submit by default.
- List every path that should trigger a refresh, including a guard if changing it should reload data. The path can name a local field, component prop, calculation, row alias, store or route field.
- Keep watched inputs separate from the fields the action writes. For example, `x-remove` changes the whole list, so watching its length to remove a row would create a loop. HTMLX warns on overlapping paths and stops circular chains. Removing the element or calling `HTMLX.stop()` releases the watch.
- Use an explicit user event for POST, PUT, PATCH and DELETE. These methods reject `x-watch`.

## Optimistic saves

Use `x-optimistic` on a write to show the proposed value while the server decides. Keep the editable draft separate from the saved value so a rejected save leaves the form ready for another try.

```html
<main x-state="member" x-value='{"name":"Lina","handle":"lina","cover":"sidi"}'>
  <form x-state="draft" x-value='{"name":"Lina","handle":"lina","cover":"sidi"}'
        x-put="/api/member" x-body="draft" x-as="member" x-optimistic>
    <input aria-label="Display name" required maxlength="32" x-model="draft.name">
    <button>Save</button>
    <button type="button" x-loading x-cancel hidden>Cancel</button>
    <p x-error hidden>Save failed. Your draft is still here.</p>
  </form>
  Saved name <strong x-text="member.name"></strong>
</main>
```

Declare a writable `x-as` destination first. A bare `x-optimistic` previews the JSON sent by `x-body`. To preview a different value, use a literal like `x-optimistic="true"` or a state reference like `x-optimistic="{draft.name}"`. These options affect the preview only. They do not change the request body.

A successful JSON response replaces the preview. Use `x-pick` for a nested result. A 204 or 205 response keeps the preview. An error, timeout, cancellation or unmount restores the previous value. A local edit or reset takes precedence over a late response or rollback, even if it sets the field to the value already on screen. Pending edits stay out of `x-persist` storage.

In a list, keep the row key unchanged during a preview. Moving the row preserves its pending save. If the preview removes its own request element through `x-if` or a list filter, HTMLX cancels the save and warns in the console. Use `x-show` or `x-disabled` to hide or disable the trigger while keeping it mounted. Cancellation cannot undo changes already made by a server.

## Routing and shared state

Put the navigation and any shared state outside the view that changes. This example has a counter on a detail page and a summary on the home page. Serve it at `/guide` and `/guide/:city` with the HTMLX script loaded. Choose Kyoto, press **Add a day**, then go back. The counter keeps its value.

```html
<div x-store="trip" x-value='{"days":0}'>
  <nav>
    <a x-link href="/guide">Home</a>
    <a x-link href="/guide/Kyoto">Kyoto</a>
  </nav>
  <main x-router>
    <template x-route="/guide" x-title="My trip">
      <p>Planned days <strong x-text="store.trip.days"></strong></p>
    </template>
    <template x-route="/guide/:city" x-title="City details">
      <section>
        <h2 x-text="route.params.city"></h2>
        <button x-increment="store.trip.days">Add a day</button>
      </section>
    </template>
    <template x-route="*">
      <p>Unknown page. <a x-link x-replace href="/guide">Go home</a></p>
    </template>
  </main>
</div>
```

### Match a URL

Use one `x-router` per document. Put each `<template x-route>` directly inside it, with a single root element for the view. Nest `x-if` and `x-for` inside that root. Literal path segments win over parameters, so `/trails/plan` takes priority over `/trails/:slug`. Ties use document order. A final slash is optional. The `*` fallback handles unmatched paths. Use `x-title` to set the tab title.

For `/trails/pine-lake?unit=km#map` matched by `/trails/:slug`, these read-only bindings are available on the page and inside components. Local names take priority. For example, `x-as="route"` or `x-state="route"` hides the navigation data in that subtree.

| Binding | Value |
| --- | --- |
| `route.path` | `/trails/pine-lake` |
| `route.params.slug` | `pine-lake` |
| `route.query.unit` | `km` |
| `route.hash` | `map` |

Parameters and query values are decoded strings. For repeated query keys the last value wins. Use `x-get="/api/trails/{route.params.slug}"` to fetch details for the active view. Changing the path or query mounts a fresh view, releases old listeners and cancels pending requests from the previous view. A change to just the fragment keeps the current view.

### Navigate without a reload

Add `x-link` to an ordinary anchor with an `href`. For links in a list, use `<a x-link="/trails/{trail.slug}" x-text="trail.name"></a>`. HTMLX encodes each field and keeps the real `href` up to date. Style the current link with `a[aria-current="page"]`.

HTMLX handles regular clicks on same-origin links matching a route. Modified clicks, downloads, external links and alternate targets keep their browser behavior. `x-replace` replaces the current history entry, including on a same-page fragment link. Back and Forward restore the view for that URL.

A generated path needs a value for every field. HTMLX removes `href` for a missing field, an empty path field, or a path segment that resolves to `.` or `..`. Empty strings and dots are valid in a query or fragment. An explicit `href=""` resolves against the document base URL as usual.

**Direct links need server support.** Serve the same HTML file for every app path and use root-relative script and stylesheet URLs. Keep API and asset routes separate. See how the [demo server](scripts/serve.mjs) serves [the trail planner](trails.html) at `/trails` and under `/trails/`. Opening the file directly cannot provide these routes.

### Share state between views

`x-store="trip"` declares state for its subtree using the same initializer as `x-state`. Reference it as `store.trip` or `store.trip.days`. Components can read and edit that store explicitly. An inner declaration of the same name takes precedence, and slotted controls keep the caller's scope. Use separate elements to declare multiple stores or to combine a store with private `x-state`.

A store lives as long as its declaring element. Put it above the router to keep edits when changing views. Back and Forward show the current store value. A reload or `HTMLX.stop()` clears in-memory state. A store with [`x-persist`](#persistent-state) reads its saved value the next time it mounts.

## Browser integration

The script waits for `DOMContentLoaded` if the page is still parsing. State writes update subscribers synchronously. A MutationObserver processes changes to markup and attributes on its next delivery. HTMLX operates in the main document.

Custom elements inside an `x-for` row can read the row alias with `HTMLX.get(this, "item")` in `connectedCallback()` when the loop declares `item`. If a callback changes the list, HTMLX reconciles each view against the latest values. Guard writes in lifecycle callbacks so they cannot keep triggering themselves. Navigation during `HTMLX.stop()` returns `false`.

For JavaScript or TypeScript projects, import the package once in a browser entry point. The import adds types for `window.HTMLX`. Use a type guard before working with an unknown field.

```ts
import "htmlx-kit"
import type { HTMLXValue } from "htmlx-kit"

function increment(button: HTMLButtonElement) {
  const count: HTMLXValue | undefined = window.HTMLX.get(button, "count")
  if (typeof count === "number") window.HTMLX.set(button, "count", count + 1)
}
```

The root import in Node does nothing, so shared modules can load during server rendering. Run code that reads `window` only in the browser. The direct `dist/htmlx.js` and `dist/htmlx.min.js` paths are browser scripts.

- `HTMLX.get(element, path)` returns a value or `undefined` for an unknown path. Objects and arrays are frozen snapshots.
- `HTMLX.set(element, path, value)` updates a declaration or an existing field. It rejects cycles, undefined, non-finite numbers and other unsupported data.
- `HTMLX.navigate("/trails/plan")` opens a matching same-origin route and returns `true` on success. Pass `{ replace: true }` as a second argument to replace the current history entry.
- `HTMLX.stop()` cancels pending startup and requests, disconnects listeners, disposes generated blocks and clears state.
- `HTMLX.start()` binds the document. Calling it twice is safe. After stopping, start restores the initial state.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| A model warns about an unknown field | Initialize the field in `x-value`. Inspect the scope with `HTMLX.get(element, "draft")`. |
| A calculation displays nothing | Check that every input is numeric and that the divisor is nonzero. Use `type="number"` on numeric inputs. |
| A saved value seems out of date | Check the origin and persistence key. Reset the declaration to restore the markup's default. |
| A list disappears after an edit | Give each row a unique, stable `x-key`. If users can enter duplicates, avoid using their text as the key. |
| A generated link has no destination | Inspect each field in the path. A missing ID leaves the link inactive. |
| A request fails with a successful HTTP status | Check the response MIME type and any `x-pick` path. Use `x-as` for JSON and `x-target` for trusted HTML. |
| A board loads once but never updates | Check `data-live` in a visible tab. Match `x-sse-event` to the server's event name and flush a blank line after each message. |
| A deep link works until a refresh | Serve the application HTML at that path. Use root-relative asset URLs. |
| A component cannot see a page variable | Pass it with `x-bind`, put it in a slot, or use an explicit `store.name` path. |

## Use the MCP server

An MCP client launches the HTMLX command as a local process. It exchanges messages on standard input and output. It opens no network port. [Install the npm package and configure your client](https://github.com/Boughzala-ayoub/htmlx#connect-an-mcp-client). From a source checkout, run `npm ci` and point the client at `node /path/to/htmlx/bin/htmlx.mjs mcp`. The offline skill runs separately without the SDK.

| Tool | Example input | Result |
| --- | --- | --- |
| `htmlx_docs` | `{"query":"filter list"}` | Up to three sections for keywords or a directive like `x-watch`. Send `{}` for the index. An unmatched query also returns the index. |
| `htmlx_starter` | `{"starter":"shop","file":"studio.css"}` | The named starter file and a list of available files. Omit `file` for a fresh index page. |
| `htmlx_check` | `{"html":"<p x-txt='qty'></p>"}` | A result with `ok`, `total` and the first 100 issues. Each includes a line, column and message. |
| `htmlx_create` | `{"starter":"inventory","name":"my-stock"}` | The new directory, project files and launch instructions. Requires `--root`. |

For a complete page, send `"page": true` with `htmlx_check`. The tool accepts up to one million characters of markup and never executes scripts, fetches URLs or reads paths from the markup. The CLI can also check files on disk. In a project with the installed package, use `npx --no -- htmlx check --page --json index.html`.

By default, the server has three read-only tools. To enable creation, start it with `mcp --root /path/to/workspace`. Only the person launching the process chooses that existing folder. Requests may create a single new child folder using letters, numbers, underscores or hyphens, starting with a letter or number. The server cannot overwrite a project, run generated code or install packages. Choose `inventory`, `shop` or `live` as the starter. For a live project, run `node server.mjs` in its folder and open the printed URL twice.

Clients that support MCP resources can read `htmlx://docs/ai`, `htmlx://docs/reference`, `htmlx://runtime/htmlx.min.js` and `htmlx://runtime/license`. These files come from the installed version.

## Develop HTMLX

For a new app, start with the [starter commands](README.md#start-a-project) or the [AI guide](AI-GUIDE.md). Run `node dist/check.mjs page.html` to check a page without installing packages. Add `--json` for file, line, column and message fields. The checker uses the runtime's directive list and calculation grammar. Check the running page for dynamic values, accessibility and server behavior.

Use Node.js 22.12 or newer and a local Chrome installation. To use a different Chromium executable, set the `CHROME` environment variable to its path.

```sh
npm ci
npm test
npm start
```

`npm test` checks types, builds both bundles and runs the [routing](tests/router.test.mjs), [binding](tests/htmlx.test.mjs), [component](tests/components.test.mjs), [HTTP](tests/requests.test.mjs), [calculation, class and persistence](tests/phase7.test.mjs), [list](tests/lists.test.mjs), [display](tests/display.test.mjs), [watch](tests/watch.test.mjs), and [live update](tests/live.test.mjs) tests against the served minified file.

`npm start` serves the [coffee queue](http://127.0.0.1:4173/coffee.html), [Postcard club](http://127.0.0.1:4173/member.html), [print shop](http://127.0.0.1:4173/catalog.html), [soda shop](http://127.0.0.1:4173/cart.html), [trail planner](http://127.0.0.1:4173/trails), [postcard studio](http://127.0.0.1:4173/components.html), [packing list](http://127.0.0.1:4173/), [counter](http://127.0.0.1:4173/counter.html) and [record queue](http://127.0.0.1:4173/requests.html). Set `PORT` to choose a different port. Run `npm run build` after source changes.

Start with [document lifecycle](src/htmlx.ts) to see how HTMLX connects [attributes](src/attributes.ts) to [state](src/state.ts), [persistence](src/persist.ts), [calculations](src/calc.ts), [formatting](src/format.ts), [HTML attributes](src/dom.ts) and [bindings](src/bindings.ts). Separate modules handle [lists and conditions](src/blocks.ts), [filtering and sorting](src/lists.ts), [components and slots](src/components.ts), [routing and history](src/router.ts), [requests](src/requests.ts), [HTTP responses](src/http.ts), [watches](src/watch.ts), and [live updates](src/live.ts).

### Measure performance

To inspect the examples at different screen widths, set `HTMLX_SHOTS=1` in your environment before running `npm test`. Chrome saves screenshots in `responsive-shots/`.

Run `npm run bench` to rebuild and measure the minified file. To compare two builds, save the older bundle outside `dist` before rebuilding, then pass both paths.

```sh
npm run bench -- ../previous.min.js dist/htmlx.min.js
```

The [benchmark](scripts/bench.mjs) serves both files locally, uses fresh Chrome pages and alternates their order. Each result is the median of five measured runs after one warm-up per file. The script checks the rendered output and reports raw and gzip sizes in bytes.

| Column | Work timed in milliseconds |
| --- | --- |
| `mount1000` | Insert 1,000 keyed rows with two text bindings and one input per row. |
| `edit100` | Change the middle row's label 100 times through its alias. |
| `unrelated100` | Update a sibling field of the same state object 100 times. |
| `reverse1000` | Reverse the array and verify that keyed DOM nodes survive. |
| `navigate20` | Replace the current history entry 20 times with the list still mounted. |
| `clear1000` | Remove the list and release its row bindings. |

Timings include synchronous DOM updates and observer delivery. They exclude page startup and network transfer, and do not measure the time until pixels appear. Compare runs on the same machine with similar background activity.

On a field edit, HTMLX copies the changed branch and reuses frozen siblings. It checks subscriptions for overlapping paths and skips rebuilding the list when its keys and rows are intact. Array copying and checking for detached rows still take time proportional to the list size. Replacing a whole list, changing a key or removing a row runs reconciliation.

### Local results for 0.6.0

The final 0.6.0 bundle is 34,623 bytes minified and 12,165 bytes with gzip. In a standalone run on Windows with Chrome 158, the median time for 100 edits to one row was 36.1 ms.

The table below records the earlier paired run, before the fixes for custom element callbacks. It compares the two bundles in the same browser session. Times are medians in milliseconds. Lower values are faster.

| Operation | 0.5.0 | 0.6.0 before review |
| --- | ---: | ---: |
| Mount 1,000 rows | 83.5 | 86.3 |
| Edit one row 100 times | 120.3 | 39.3 |
| Edit a sibling field 100 times | 34.8 | 12.6 |
| Reverse the list | 10.0 | 10.2 |
| Navigate 20 times | 274.5 | 281.1 |
| Clear the list | 21.5 | 23.4 |

The largest gain came from editing one row. Mounting, reversing, navigating and clearing took slightly longer in the paired run. Timings vary with the machine and workload.
