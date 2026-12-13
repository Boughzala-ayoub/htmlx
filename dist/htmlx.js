/*! HTMLX 0.13.1
MIT License

Copyright (c) 2026 Ayoub Boughzala

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
if (typeof document !== "undefined" && typeof window !== "undefined" && typeof Element !== "undefined") {
"use strict";
(() => {
  // src/attributes.ts
  var actions = ["x-increment", "x-decrement", "x-reset", "x-toggle", "x-set", "x-append", "x-remove", "x-emit"];
  var methods = ["x-get", "x-post", "x-put", "x-patch", "x-delete"];
  var feedback = ["x-loading", "x-error", "x-empty", "x-success"];
  var liveAttributes = ["x-sse", "x-sse-event", "x-poll"];
  var listAttributes = ["x-filter", "x-query", "x-where", "x-sort", "x-count"];
  var domAttributes = ["x-attr", "x-src", "x-href", "x-disabled", "x-readonly", "x-required"];
  var attributes = [
    "x-state",
    "x-value",
    "x-text",
    "x-model",
    "x-show",
    "x-if",
    "x-for",
    "x-key",
    ...listAttributes,
    "x-on",
    "x-when",
    "x-from",
    "x-to",
    "x-reset-after",
    ...actions,
    ...methods,
    ...feedback,
    ...liveAttributes,
    "x-as",
    "x-pick",
    "x-target",
    "x-swap",
    "x-body",
    "x-delay",
    "x-timeout",
    "x-reload",
    "x-cancel",
    "x-watch",
    "x-optimistic",
    "x-component",
    "x-use",
    "x-props",
    "x-bind",
    "x-store",
    "x-router",
    "x-route",
    "x-title",
    "x-link",
    "x-replace",
    "x-validate",
    "x-calc",
    "x-precision",
    "x-persist",
    "x-class",
    ...domAttributes,
    "x-format",
    "x-locale",
    "x-currency"
  ];
  var selector = [...attributes.map((attr2) => "[" + attr2 + "]"), "slot"].join(",");
  var namePattern = /^[a-zA-Z_][\w-]*$/;
  var pathPattern = /^[a-zA-Z_][\w-]*(?:\.[a-zA-Z_][\w-]*)*$/;
  var customEvent = /^htmlx:[a-zA-Z_][\w-]*$/;
  var flags = [
    ["disabled", "button,input,select,textarea,fieldset,option,optgroup"],
    ["required", "input,select,textarea"],
    ["readonly", "input,textarea"]
  ];
  function bindable(name) {
    return /^(?:alt|title|placeholder|datetime|width|height|min|max|step|minlength|maxlength|(?:aria|data)-[a-z][a-z0-9_-]*)$/.test(name) && !["data-request", "data-live", "aria-busy", "aria-current"].includes(name);
  }
  function attr(el, name) {
    return Element.prototype.getAttribute.call(el, name);
  }
  function warn(el, message) {
    console.warn("[HTMLX] " + message, el);
  }
  function parse(el) {
    const name = attr(el, "x-state")?.trim();
    const store = attr(el, "x-store")?.trim();
    const raw = attr(el, "x-value");
    if (name !== void 0 && !namePattern.test(name)) warn(el, "Expected a name in x-state");
    if (store !== void 0 && !namePattern.test(store)) warn(el, "Expected a name in x-store");
    if (name !== void 0 && store !== void 0) warn(el, "Put x-state and x-store on separate elements");
    if (raw !== null && name === void 0 && store === void 0) warn(el, "x-value needs x-state or x-store on the same element");
    const present = actions.filter((key) => attr(el, key) !== null);
    const network = methods.filter((key) => attr(el, key) !== null);
    if (!network.length && liveAttributes.some((key) => attr(el, key) !== null)) warn(el, "Live updates need x-get");
    if (!network.length && attr(el, "x-optimistic") !== null) warn(el, "x-optimistic needs a write request");
    if (!network.length && !present.length && attr(el, "x-watch") !== null) warn(el, "x-watch needs an action or x-get");
    const count = present.length + network.length + Number(attr(el, "x-reload") !== null) + Number(attr(el, "x-cancel") !== null);
    if (count > 1) warn(el, "Use only one action per element");
    return {
      name: name && namePattern.test(name) ? name : void 0,
      raw,
      store: name === void 0 && store && namePattern.test(store) ? store : void 0,
      action: count === 1 ? present[0] : void 0,
      method: count === 1 ? network[0] : void 0,
      control: count !== 1 ? void 0 : attr(el, "x-reload") !== null ? "reload" : attr(el, "x-cancel") !== null ? "cancel" : void 0
    };
  }
  function condition(el, source, resolve) {
    const match2 = /^(!?)\s*([\w.-]+)(?:\s*(==|!=|>=|<=|>|<)\s*(.+))?$/.exec(source.trim());
    if (!match2 || match2[1] && match2[3]) return warn(el, "Invalid condition " + source);
    const ref = resolve(match2[2]);
    if (!ref) return;
    const op = match2[3];
    let expected;
    if (op) {
      try {
        expected = JSON.parse(match2[4]);
      } catch {
        return warn(el, "Expected a JSON literal in " + source);
      }
      if (expected !== null && typeof expected === "object") return warn(el, "Compare a scalar value");
      if (!["==", "!="].includes(op) && !Number.isFinite(expected)) return warn(el, "Expected a number in " + source);
    }
    const test = () => {
      const value = ref.value;
      if (value === void 0) return false;
      if (!op) return match2[1] ? !value : Boolean(value);
      if (op === "==") return value === expected;
      if (op === "!=") return value !== expected;
      if (typeof value !== "number" || typeof expected !== "number") return false;
      switch (op) {
        case ">":
          return value > expected;
        case "<":
          return value < expected;
        case ">=":
          return value >= expected;
        default:
          return value <= expected;
      }
    };
    return { test, ref };
  }

  // src/dom.ts
  var dom = Element.prototype;
  function scalar(value) {
    return value == null || typeof value === "object" ? null : String(value);
  }
  var originals = /* @__PURE__ */ new WeakMap();
  function savedAttributes(el) {
    const saved = originals.get(el);
    if (saved?.detachedSrc !== void 0 && saved.detachedSrc !== attr(el, "src")) {
      originals.delete(el);
      return;
    }
    return saved;
  }
  function writeAttribute(el, name, text) {
    if (attr(el, name) === text) return;
    if (text === null) dom.removeAttribute.call(el, name);
    else dom.setAttribute.call(el, name, text);
  }
  function restoreAttributes(el, discard = false) {
    const saved = savedAttributes(el);
    if (!saved) return;
    for (const [name, value] of saved.values) {
      if (discard && name === "src") {
        saved.detachedSrc = attr(el, name);
        continue;
      }
      saved.values.delete(name);
      writeAttribute(el, name, value);
    }
    if (!saved.values.size) originals.delete(el);
  }
  function allowed(raw, direct) {
    if (!raw.trim() || /[\x00-\x1f\x7f\\]/.test(raw)) return false;
    try {
      const url = new URL(raw, document.baseURI);
      if (url.username || url.password) return false;
      if (url.protocol === "http:" || url.protocol === "https:") return direct || url.origin === location.origin;
      return location.protocol === "file:" && url.protocol === "file:" && !/^(?:\/|[a-z][\w+.-]*:)/i.test(raw.trim()) && url.href.startsWith(new URL(".", location.href).href);
    } catch {
      return false;
    }
  }
  function urlBinding(el, key, source, resolve, cleanup, writer) {
    if (key === "src" ? !(el instanceof HTMLImageElement) : !(el instanceof HTMLAnchorElement)) {
      return warn(el, "Use x-src on an image or x-href on a link");
    }
    if (key === "href" && attr(el, "x-link") !== null) return warn(el, "Choose either x-href or x-link");
    const write2 = writer(key);
    const path = source.trim();
    const direct = pathPattern.test(path);
    const parts = [...path.matchAll(/\{([^{}]+)\}/g)];
    if (!direct && (!parts.length || /[{}]/.test(path.replace(/\{[^{}]+\}/g, "")) || /^(?:\/\/|[a-z][\w+.-]*:)/i.test(path))) {
      write2(null);
      return warn(el, "Expected a state path or local URL template in x-" + key);
    }
    const refs = /* @__PURE__ */ new Map();
    for (const name of direct ? [path] : parts.map((part) => part[1])) {
      if (refs.has(name)) continue;
      const ref = resolve(name);
      if (!ref) return write2(null);
      refs.set(name, ref);
    }
    function update() {
      let raw = null;
      if (direct) {
        const value = refs.get(path).value;
        if (typeof value === "string") raw = value.trim();
      } else {
        const pathEnd = path.split(/[?#]/, 1)[0].length;
        let valid = true;
        const built = path.replace(/\{([^{}]+)\}/g, (_, name, offset) => {
          const value = scalar(refs.get(name).value);
          if (value !== null && (value !== "" || offset >= pathEnd)) {
            try {
              return encodeURIComponent(value);
            } catch {
            }
          }
          valid = false;
          return "";
        });
        const segments = built.split(/[?#]/, 1)[0].split("/");
        if (path.startsWith("./")) segments.shift();
        if (valid && !/^(?:\/\/|[a-z][\w+.-]*:)/i.test(built) && !segments.some((part) => /^(?:\.|%2e){1,2}$/i.test(part))) raw = built;
      }
      write2(raw && allowed(raw, direct) ? raw : null);
    }
    let ready = false;
    for (const ref of refs.values()) cleanup(ref.subscribe(() => {
      if (ready) update();
    }));
    ready = true;
    update();
  }
  function bindAttributes(el, resolve, cleanup) {
    const previous = savedAttributes(el)?.values;
    const next = /* @__PURE__ */ new Map();
    const writer = (name) => {
      next.set(name, previous?.has(name) ? previous.get(name) : attr(el, name));
      previous?.delete(name);
      return (text) => writeAttribute(el, name, text);
    };
    for (const name of ["src", "href"]) {
      const source = attr(el, "x-" + name);
      if (source !== null) urlBinding(el, name, source, resolve, cleanup, writer);
    }
    for (const [name, selector2] of flags) {
      const rule = attr(el, "x-" + name);
      if (rule === null) continue;
      if (!(el instanceof HTMLElement) || !dom.matches.call(el, selector2)) {
        warn(el, "Unsupported control for x-" + name);
        continue;
      }
      const check = condition(el, rule, resolve);
      if (!check) continue;
      const write2 = writer(name);
      cleanup(check.ref.subscribe(() => write2(check.test() ? "" : null)));
    }
    const seen = /* @__PURE__ */ new Set();
    for (const pair of attr(el, "x-attr")?.split(",") ?? []) {
      const [key, path, extra] = pair.split(":").map((s) => s.trim());
      const name = key?.toLowerCase();
      if (!name || !bindable(name) || seen.has(name) || !path || extra !== void 0) {
        warn(el, "Unsupported or duplicate attribute in x-attr: " + pair);
        continue;
      }
      seen.add(name);
      const ref = resolve(path);
      if (!ref) continue;
      const write2 = writer(name);
      cleanup(ref.subscribe((value) => write2(scalar(value))));
    }
    restoreAttributes(el);
    if (next.size) originals.set(el, { values: next });
  }

  // src/state.ts
  function overlapsPath(a, b) {
    for (let i = 0; i < a.length && i < b.length; i++) {
      const x = a[i], y = b[i];
      if (x !== y && (typeof x === "string" || typeof y === "string" || x.index !== y.index)) return false;
    }
    return true;
  }
  var owned = /* @__PURE__ */ new WeakSet();
  function freeze(value) {
    owned.add(value);
    Object.freeze(value);
    return value;
  }
  var identities = /* @__PURE__ */ new WeakMap();
  function rowKey(items, index) {
    let keys = identities.get(items);
    if (!keys) {
      keys = [];
      identities.set(items, keys);
    }
    return keys[index] ?? (keys[index] = /* @__PURE__ */ Symbol());
  }
  function copyList(items, removeAt) {
    const copy = items.slice();
    const keys = identities.get(items)?.slice();
    if (removeAt !== void 0) {
      copy.splice(removeAt, 1);
      keys?.splice(removeAt, 1);
    }
    if (keys) identities.set(copy, keys);
    return copy;
  }
  function snapshot(value, visiting = /* @__PURE__ */ new Set()) {
    if (value === null || typeof value === "string" || typeof value === "boolean" || typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value !== "object" || visiting.has(value)) throw new TypeError("Expected acyclic JSON data");
    if (owned.has(value)) return value;
    visiting.add(value);
    let copy;
    if (Array.isArray(value)) {
      copy = Array.from(value, (item) => snapshot(item, visiting));
      const keys = identities.get(value);
      if (keys) identities.set(copy, keys);
    } else {
      const proto = Object.getPrototypeOf(value);
      if (proto !== Object.prototype && proto !== null) throw new TypeError("Expected a plain record");
      copy = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, snapshot(item, visiting)]));
    }
    visiting.delete(value);
    return freeze(copy);
  }
  function initialValue(raw) {
    if (raw === null) return 0;
    try {
      return snapshot(JSON.parse(raw));
    } catch {
      return raw;
    }
  }
  function owns(edit, root) {
    let value = root;
    for (const part of edit.path) {
      if (typeof part === "object" && part.key !== void 0) {
        if (!Array.isArray(value)) return false;
        const items = value;
        const key = (i) => part.keyPath ? read(items[i], part.keyPath) : rowKey(items, i);
        if (part.index < 0 || part.index >= items.length || key(part.index) !== part.key) {
          part.index = items.findIndex((_, i) => key(i) === part.key);
        }
        if (part.index < 0) return false;
      }
      value = read(value, [part]);
    }
    return Object.is(value, edit.draft);
  }
  function retainedRow(edit, path, previous, updated) {
    const row = edit.path[path.length];
    if (typeof row !== "object") return false;
    const index = row.index;
    const record = edit.path.slice(0, path.length + 1);
    const before = read(previous, record);
    if (!owns(edit, updated)) return false;
    const after = read(updated, record);
    return Object.is(before, after) || index !== row.index && JSON.stringify(before) === JSON.stringify(after);
  }
  var State = class {
    constructor(name, raw) {
      this.name = name;
      this.raw = raw;
      this.session = false;
      this.readers = /* @__PURE__ */ new Set();
      this.initial = this.current = initialValue(raw);
    }
    get value() {
      return this.current;
    }
    set value(next) {
      this.write([], next);
    }
    // Pending edits are visible in bindings but stay out of persistent storage.
    get confirmed() {
      let value = this.current;
      this.previews?.forEach((edit) => {
        value = replace(value, edit.path, edit.before);
      });
      return value;
    }
    preview(path, draft) {
      const edit = {
        path: path.map((part) => typeof part === "string" ? part : { ...part }),
        before: read(this.current, path),
        draft: snapshot(draft)
      };
      return {
        apply: () => {
          if (!owns(edit, replace(this.current, edit.path, edit.draft))) {
            throw new Error("An optimistic update cannot change its row key");
          }
          this.previews ?? (this.previews = /* @__PURE__ */ new Set());
          this.previews.add(edit);
          this.write(edit.path, edit.draft, "preview");
        },
        finish: (success, data) => {
          if (!this.previews?.has(edit)) return;
          const value = success && data !== void 0 ? snapshot(data) : edit.draft;
          this.previews.delete(edit);
          if (!success) this.write(edit.path, edit.before, "rollback");
          else if (Object.is(value, edit.draft)) this.save?.();
          else this.write(edit.path, value);
        }
      };
    }
    write(path, next, mode = "edit") {
      const previous = this.current;
      const same = Object.is(next, read(previous, path));
      const updated = same ? previous : replace(previous, path, snapshot(next));
      const commit = mode === "edit" || mode === "reset";
      let retired = false;
      this.previews?.forEach((edit) => {
        const retain = commit && overlapsPath(path, edit.path) ? mode === "edit" && !same && retainedRow(edit, path, previous, updated) : owns(edit, updated);
        if (!retain) {
          this.previews.delete(edit);
          retired = true;
        }
      });
      if (same) {
        if (retired || mode === "reset" && !path.length) this.save?.();
        return;
      }
      const changed = path.map((part) => typeof part === "string" ? part : { index: part.index, initial: part.initial });
      this.current = updated;
      if (commit) this.save?.();
      for (const entry of [...this.readers]) {
        if (overlapsPath(changed, entry.watched) && this.readers.has(entry)) {
          entry.reader(this.current === updated ? changed : [], previous);
        }
      }
    }
    subscribe(path, reader) {
      const entry = { reader, watched: path };
      this.readers.add(entry);
      reader([], this.current);
      return () => this.readers.delete(entry);
    }
  };
  function read(value, path) {
    for (const part of path) {
      if (typeof part !== "string") {
        value = Array.isArray(value) ? value[part.index] : void 0;
      } else if (Array.isArray(value) || typeof value === "string") {
        value = part === "length" ? value.length : void 0;
      } else if (value && typeof value === "object" && Object.prototype.hasOwnProperty.call(value, part)) {
        value = value[part];
      } else return void 0;
    }
    return value;
  }
  function replace(value, [part, ...rest], next) {
    if (part === void 0) return next;
    if (typeof part === "object" && Array.isArray(value) && part.index in value) {
      const copy = copyList(value);
      copy[part.index] = replace(value[part.index], rest, next);
      return freeze(copy);
    }
    if (typeof part === "string" && value && typeof value === "object" && !Array.isArray(value) && Object.prototype.hasOwnProperty.call(value, part)) {
      return freeze({ ...value, [part]: replace(value[part], rest, next) });
    }
    throw new TypeError("Only existing state fields can be changed");
  }
  var Ref = class _Ref {
    constructor(state, path = [], locked = false) {
      this.state = state;
      this.path = path;
      this.locked = locked;
    }
    child(...parts) {
      return new _Ref(this.state, [...this.path, ...parts], this.locked);
    }
    asProp() {
      return new _Ref(this.state, this.path, true);
    }
    get value() {
      return read(this.state.value, this.path);
    }
    get writable() {
      if (this.locked || this.value === void 0) return false;
      if (this.path[this.path.length - 1] !== "length") return true;
      const parent = read(this.state.value, this.path.slice(0, -1));
      return typeof parent !== "string" && !Array.isArray(parent);
    }
    get initial() {
      const row = [...this.path].reverse().find((part) => typeof part === "object");
      return row ? read(row.initial, this.path.slice(this.path.lastIndexOf(row) + 1)) : read(this.state.initial, this.path);
    }
    reset() {
      const value = this.initial;
      if (value === void 0 || !this.writable) return;
      this.state.write(this.path, value, "reset");
    }
    set value(next) {
      if (this.locked) throw new TypeError("Component props, calculations and routes are read-only");
      if (next === void 0) throw new TypeError("Undefined is not a state value");
      this.state.write(this.path, next);
    }
    subscribe(render2) {
      let first = true;
      let last;
      return this.state.subscribe(this.path, (changed, previous) => {
        const value = this.value;
        if (!first && Object.is(last, value)) return;
        const position = changed[this.path.length];
        const index = typeof position === "object" && Object.is(last, read(previous, this.path)) ? position.index : void 0;
        first = false;
        last = value;
        render2(value, index);
      });
    }
  };

  // src/format.ts
  function asText(value) {
    return value !== null && typeof value === "object" ? JSON.stringify(value) : String(value ?? "");
  }
  function write(el, next) {
    if (el.textContent !== next || el.childElementCount) el.textContent = next;
  }
  function calendar(value) {
    if (typeof value !== "string" || !/^\d{4}-\d\d-\d\d$/.test(value)) return;
    const date = /* @__PURE__ */ new Date(value + "T00:00:00Z");
    if (Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value) return date;
  }
  function display(el, resolve, cleanup, calculated2 = false) {
    const style = attr(el, "x-format")?.trim();
    const precision = attr(el, "x-precision")?.trim();
    if (style === void 0 && !calculated2) {
      if (precision !== void 0) warn(el, "Use x-precision with a numeric x-format or a displayed x-calc");
      return (value) => write(el, asText(value));
    }
    if (calculated2 && style === "date") return warn(el, 'Use x-format="date" with x-text and a YYYY-MM-DD string');
    if (precision !== void 0 && (!/^(?:[0-9]|1[0-9]|20)$/.test(precision) || style === "date")) {
      return warn(el, 'Use x-precision="0" through "20" on numeric output');
    }
    const digits = precision === void 0 ? void 0 : Number(precision);
    if (style === void 0) return (value) => {
      const text = typeof value !== "number" ? "" : digits === void 0 ? String(value) : value.toFixed(digits).replace(/^-0(?=$|\.0+$)/, "0");
      write(el, text);
    };
    if (style !== "number" && style !== "currency" && style !== "percent" && style !== "date") {
      return warn(el, 'Expected x-format="number", "currency", "percent" or "date"');
    }
    const kind = style === "number" ? "decimal" : style;
    const inputs = [];
    function option(key, fallback) {
      const raw = attr(el, key)?.trim() ?? fallback;
      const match2 = /^\{([^{}]+)\}$/.exec(raw);
      if (!match2) return () => raw;
      const ref = resolve(match2[1]);
      if (ref) inputs.push(ref);
      return () => typeof ref?.value === "string" ? ref.value.trim() : "";
    }
    const locale = option("x-locale", document.documentElement.lang.trim() || navigator.language);
    const currency = style === "currency" ? option("x-currency", "USD") : void 0;
    let latest;
    let formatter;
    function render2(value) {
      latest = value;
      const n = style === "date" ? calendar(value)?.getTime() : value;
      if (!formatter || typeof n !== "number") return write(el, "");
      const text = formatter.format(n);
      write(el, n <= 0 && formatter instanceof Intl.NumberFormat && text === formatter.format(-0) ? formatter.format(0) : text);
    }
    function configure() {
      try {
        formatter = kind === "date" ? new Intl.DateTimeFormat(locale(), { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" }) : new Intl.NumberFormat(locale(), {
          style: kind,
          currency: currency?.(),
          minimumFractionDigits: digits,
          maximumFractionDigits: digits
        });
      } catch {
        formatter = void 0;
        warn(el, "Check the locale and currency in x-format");
      }
    }
    let ready = false;
    for (const ref of inputs) cleanup(ref.subscribe(() => {
      if (!ready) return;
      configure();
      render2(latest);
    }));
    configure();
    ready = true;
    return render2;
  }

  // src/watch.ts
  var active;
  var initializing = false;
  function initializeWatches(work) {
    const previous = initializing;
    initializing = true;
    try {
      work();
    } finally {
      initializing = previous;
    }
  }
  function within(chain, work) {
    const parent = active;
    active = chain;
    try {
      work();
    } finally {
      active = parent;
    }
  }
  function captureWatch(owner2) {
    const chain = owner2 && !active?.has(owner2) ? new Set(active).add(owner2) : active;
    return (commit) => within(chain, commit);
  }
  function watch(el, source, resolve, cleanup, targets, run, options2) {
    const paths = new Set(source.split(",").map((path) => path.trim()));
    const inputs = [];
    for (const name of paths) {
      if (!pathPattern.test(name)) return warn(el, "Expected comma-separated state paths in x-watch");
      const ref = resolve(name);
      if (!ref) return;
      if (targets.some((out) => out && ref.state === out.state && overlapsPath(ref.path, out.path))) {
        return warn(el, "Keep x-watch inputs separate from the fields this action writes");
      }
      inputs.push(ref);
    }
    let pending2;
    let ready = false;
    function cancel() {
      pending2 = void 0;
    }
    function schedule(mounting = false) {
      if (!ready || initializing && !mounting || !document.contains(el)) return;
      if (active?.has(el)) {
        if (!options2.guard || options2.guard()) warn(el, "Stopped an x-watch cycle");
        return;
      }
      if (pending2) {
        if (!mounting) pending2.mountOnly = false;
        active?.forEach((owner2) => pending2.chain.add(owner2));
      } else {
        const job = pending2 = { chain: new Set(active).add(el), mountOnly: mounting };
        queueMicrotask(() => {
          if (pending2 !== job) return;
          cancel();
          if (document.contains(el)) within(job.chain, () => run(job.mountOnly));
        });
      }
      if (!mounting) options2.invalidate?.();
    }
    for (const input of inputs) cleanup(input.subscribe(() => schedule()));
    cleanup(() => {
      ready = false;
      cancel();
    });
    ready = true;
    return { cancel, load: () => schedule(true) };
  }

  // src/bindings.ts
  function listen(el, event, fn, cleanup) {
    Element.prototype.addEventListener.call(el, event, fn);
    cleanup(() => Element.prototype.removeEventListener.call(el, event, fn));
  }
  function choice(raw, sample) {
    if (typeof sample === "number" && raw.trim() && Number.isFinite(Number(raw))) return Number(raw);
    if (typeof sample === "boolean" && (raw === "true" || raw === "false")) return raw === "true";
    return raw;
  }
  function choiceSample(values) {
    if (!Array.isArray(values) || !values.length) return;
    const first = values[0];
    if (values.every((value) => typeof value === typeof first)) return first;
  }
  function model(el, ref, cleanup) {
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) || ["file", "button", "image", "reset", "submit", "hidden"].includes(el.type)) {
      return warn(el, "x-model requires an editable form control");
    }
    const input = el instanceof HTMLInputElement ? el : null;
    const numeric2 = input && ["number", "range"].includes(input.type);
    const multiple = el instanceof HTMLSelectElement && el.multiple ? el : null;
    const render2 = (value) => {
      const text = asText(value);
      if (input?.type === "checkbox") input.checked = Boolean(value);
      else if (input?.type === "radio") input.checked = choice(input.value, value) === value;
      else if (multiple) {
        const sample = choiceSample(value);
        const selected = new Set(Array.isArray(value) ? value : []);
        for (const option of multiple.options) option.selected = selected.has(choice(option.value, sample));
      } else if (el instanceof HTMLSelectElement) {
        const option = Array.from(el.options).find((opt) => choice(opt.value, value) === value);
        el.value = option?.value ?? text;
      } else if (el.value !== text && !(numeric2 && input.valueAsNumber === value)) el.value = text;
    };
    cleanup(ref.subscribe(render2));
    if (el instanceof HTMLSelectElement || input?.type === "range") {
      const changes = new MutationObserver(() => render2(ref.value));
      changes.observe(el, el instanceof HTMLSelectElement ? { childList: true, subtree: true } : { attributeFilter: ["min", "max", "step"] });
      cleanup(() => changes.disconnect());
    }
    const update = (event) => {
      if (event instanceof InputEvent && event.isComposing) return;
      if (!ref.writable) {
        render2(ref.value);
        return warn(el, "x-model needs an existing writable field");
      }
      const current = ref.value;
      if (input?.type === "checkbox") ref.value = input.checked;
      else if (input?.type === "radio") {
        if (input.checked) ref.value = choice(input.value, current ?? ref.initial);
      } else if (multiple) {
        const sample = choiceSample(Array.isArray(current) && current.length ? current : ref.initial);
        const selected = Array.from(multiple.selectedOptions, (option) => choice(option.value, sample));
        if (!Array.isArray(current) || current.length !== selected.length || selected.some((value, index) => value !== current[index])) ref.value = selected;
      } else if (el instanceof HTMLSelectElement) ref.value = choice(el.value, current ?? ref.initial);
      else if (numeric2) ref.value = Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : null;
      else ref.value = el.value;
    };
    listen(el, "input", update, cleanup);
    listen(el, "change", update, cleanup);
    listen(el, "compositionend", update, cleanup);
  }
  function visibility(el, check, cleanup) {
    const html = el instanceof HTMLElement;
    const style = Reflect.get(html ? HTMLElement.prototype : SVGElement.prototype, "style", el);
    const hidden = attr(el, "hidden");
    const display2 = style.display;
    const priority = style.getPropertyPriority("display");
    cleanup(check.ref.subscribe(() => {
      const show = check.test();
      if (html) Element.prototype.toggleAttribute.call(el, "hidden", !show);
      if (!show) style.setProperty("display", "none", "important");
      else if (display2 === "none") style.removeProperty("display");
      else style.setProperty("display", display2, priority);
    }));
    cleanup(() => {
      if (html) {
        if (hidden === null) Element.prototype.removeAttribute.call(el, "hidden");
        else Element.prototype.setAttribute.call(el, "hidden", hidden);
      }
      style.setProperty("display", display2, priority);
    });
  }
  function validate(el, event) {
    if (attr(el, "x-validate") === null) return true;
    const form = el instanceof HTMLFormElement ? el : el instanceof HTMLButtonElement || el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || el instanceof HTMLFieldSetElement || el instanceof HTMLOutputElement ? el.form : Element.prototype.closest.call(el, "form");
    if (!(form instanceof HTMLFormElement)) {
      warn(el, "x-validate needs an associated form");
      return false;
    }
    const submitter = event instanceof SubmitEvent ? event.submitter : el;
    return attr(form, "novalidate") !== null || submitter && attr(submitter, "formnovalidate") !== null || HTMLFormElement.prototype.reportValidity.call(form);
  }
  function classes(el, source, resolve, cleanup) {
    const tokens = Reflect.get(Element.prototype, "classList", el);
    const seen = /* @__PURE__ */ new Set();
    let start2 = 0;
    let quoted = false;
    for (let i = 0; i <= source.length; i++) {
      if (quoted && source[i] === "\\" && i + 1 < source.length) {
        i++;
        continue;
      }
      if (source[i] === '"') quoted = !quoted;
      if (i < source.length && (quoted || source[i] !== ",")) continue;
      if (quoted) return warn(el, "Unclosed quote in x-class");
      const rule = source.slice(start2, i);
      start2 = i + 1;
      const pair = /^\s*([A-Za-z_-][\w-]*)\s*:\s*(.+)$/s.exec(rule);
      if (!pair || seen.has(pair[1])) {
        warn(el, 'Expected unique class names in x-class="name: condition"');
        continue;
      }
      const name = pair[1];
      seen.add(name);
      const check = condition(el, pair[2], resolve);
      if (!check) continue;
      const original = tokens.contains(name);
      cleanup(check.ref.subscribe(() => tokens.toggle(name, check.test())));
      cleanup(() => tokens.toggle(name, original));
    }
  }
  function presentation(el, resolve, cleanup) {
    const show = attr(el, "x-show");
    if (show !== null && (el instanceof HTMLElement || el instanceof SVGElement)) {
      const check = condition(el, show, resolve);
      if (check) visibility(el, check, cleanup);
    }
    const rules = attr(el, "x-class");
    if (rules !== null) classes(el, rules, resolve, cleanup);
  }
  function connect(el, action, resolve, cleanup, remove) {
    const text = attr(el, "x-text");
    if (text !== null && !Element.prototype.matches.call(el, "script, style")) {
      const ref2 = resolve(text);
      const render2 = ref2 && display(el, resolve, cleanup);
      if (ref2 && render2) cleanup(ref2.subscribe(render2));
    } else if (text === null && attr(el, "x-format") !== null && (attr(el, "x-calc") === null || attr(el, "x-as") !== null)) {
      warn(el, "x-format needs x-text or a displayed x-calc");
    }
    const field2 = attr(el, "x-model");
    if (field2 !== null) {
      const ref2 = resolve(field2);
      if (ref2) model(el, ref2, cleanup);
    }
    if (!action) return;
    const watched = attr(el, "x-watch");
    if (watched !== null && attr(el, "x-on") !== null) return warn(el, "Choose x-watch or x-on for an action");
    const event = attr(el, "x-on") ?? "click";
    const custom = customEvent.test(event);
    if (!["click", "dblclick", "change", "input", "submit"].includes(event) && (!custom || action === "x-emit")) {
      return warn(el, "Unsupported event " + event);
    }
    const target = attr(el, action).trim();
    if (action === "x-emit" && !namePattern.test(target)) return warn(el, "Invalid event name");
    const ref = action === "x-emit" ? void 0 : resolve(target);
    if (!ref && action !== "x-emit") return;
    const when = attr(el, "x-when");
    const guard = when !== null ? condition(el, when, resolve) : void 0;
    let source;
    let detail;
    let literal = null;
    const resetName = attr(el, "x-reset-after");
    const reset = resetName !== null ? resolve(resetName) : void 0;
    if (resetName !== null && (!reset || action !== "x-append")) return warn(el, "x-reset-after needs an append action and a state name");
    if (action === "x-set" || action === "x-append" || action === "x-emit") {
      const from = attr(el, "x-from")?.trim();
      const to = attr(el, "x-to");
      if (from !== void 0 && to !== null) return warn(el, "Supply either x-from or x-to");
      if (custom && (from === "$event" || from?.startsWith("$event."))) {
        if (!pathPattern.test(from.slice(1))) return warn(el, "Invalid event payload path");
        detail = from.split(".").slice(1);
      } else if (from !== void 0) {
        source = resolve(from);
        if (!source) return;
      } else if (to !== null) literal = initialValue(to);
      else if (action !== "x-emit") return warn(el, "Supply either x-from or x-to");
    }
    function run(e) {
      if (event === "submit") e?.preventDefault();
      if (when !== null && !guard?.test()) return;
      if (!validate(el, e)) return e?.preventDefault();
      const next = detail ? read(e.detail, detail) : source ? source.value : literal;
      if (action === "x-emit") {
        if (next !== void 0) Element.prototype.dispatchEvent.call(
          el,
          new CustomEvent("htmlx:" + target, { bubbles: true, detail: next })
        );
        return;
      }
      if (!ref) return;
      if (!ref.writable) return warn(el, action + " needs an existing writable field");
      const current = ref.value;
      switch (action) {
        case "x-reset":
          ref.reset();
          break;
        case "x-toggle":
          if (typeof current === "boolean") ref.value = !current;
          else warn(el, "x-toggle requires boolean state");
          break;
        case "x-set":
          if (next !== void 0) ref.value = next;
          break;
        case "x-append": {
          if (!Array.isArray(current) || next === void 0) return warn(el, "x-append requires a list and a value");
          const items = copyList(current);
          items.push(next);
          ref.value = items;
          reset?.reset();
          break;
        }
        case "x-remove":
          remove(ref);
          break;
        default:
          if (typeof current === "number") ref.value = current + (action === "x-increment" ? 1 : -1);
          else warn(el, action + " requires numeric state");
      }
    }
    if (watched === null) return listen(el, event, run, cleanup);
    const destination = action === "x-remove" && ref && typeof ref.path[ref.path.length - 1] === "object" ? new Ref(ref.state, ref.path.slice(0, -1)) : ref;
    watch(el, watched, resolve, cleanup, [destination, reset], () => run(), { guard: guard?.test });
  }

  // src/lists.ts
  function field(name) {
    if (name === ".") return [];
    if (!pathPattern.test(name)) throw Error('Expected a row field or "."');
    return name.split(".");
  }
  function fold(value) {
    if (value == null || typeof value === "object") return "";
    return String(value).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  }
  function order(spec) {
    const reverse = spec.startsWith("-");
    return { path: field(reverse ? spec.slice(1) : spec), direction: reverse ? -1 : 1 };
  }
  var collator;
  function compare(a, b, direction) {
    const missingA = a == null || typeof a === "object";
    const missingB = b == null || typeof b === "object";
    if (missingA || missingB) return Number(missingA) - Number(missingB);
    if (typeof a === "string" && typeof b === "string") {
      collator ?? (collator = new Intl.Collator(void 0, { numeric: true, sensitivity: "base" }));
      return direction * collator.compare(a, b);
    }
    if (typeof a !== typeof b) return direction * (typeof a < typeof b ? -1 : 1);
    return direction * (Number(a) - Number(b));
  }
  function listView(host, list, resolve, size) {
    const refs = /* @__PURE__ */ new Map();
    function input(name) {
      const ref = refs.get(name) ?? resolve(name);
      if (!ref) throw Error();
      refs.set(name, ref);
      return ref;
    }
    const filter = attr(host, "x-filter");
    const queryName = attr(host, "x-query");
    if (filter === null !== (queryName === null)) throw Error("Use x-filter and x-query together");
    const fields2 = filter?.split(",").map((s) => field(s.trim()));
    const query = queryName === null ? void 0 : input(queryName.trim());
    const checks = attr(host, "x-where")?.split(",").map((pair) => {
      const [key, name, extra] = pair.split(":").map((s) => s.trim());
      if (!key || !name || extra !== void 0) throw Error('Expected x-where="field: state"');
      return { path: field(key), ref: input(name) };
    }) ?? [];
    const sort = attr(host, "x-sort")?.trim();
    const dynamic = sort?.match(/^\{(.+)\}$/);
    const sortBy = dynamic ? input(dynamic[1].trim()) : void 0;
    const fixed = sort === void 0 || dynamic ? void 0 : order(sort);
    const target = attr(host, "x-count");
    const count = target === null ? void 0 : resolve(target);
    if (target !== null && !count) throw Error();
    if (target !== null && (!count?.writable || typeof count.value !== "number" || [list, ...refs.values()].some((ref) => ref.state === count.state && overlapsPath(ref.path, count.path)))) {
      throw Error("x-count needs a separate writable numeric field");
    }
    let publishing = false;
    function report() {
      if (!count || publishing || count.value === size()) return;
      publishing = true;
      try {
        for (let attempts = 0; document.contains(host) && count.value !== size(); attempts++) {
          if (attempts >= 8 || !count.writable || typeof count.value !== "number") {
            return warn(host, "Check x-count for a cycle, competing writer or invalid field");
          }
          const next = size();
          count.value = next;
          if (count.value !== next && count.value !== size() && document.contains(host)) {
            return warn(host, "Give each x-count its own numeric field");
          }
        }
      } finally {
        publishing = false;
      }
    }
    function select(items) {
      const text = fold(query?.value).trim();
      const criteria = checks.map(({ path, ref }) => ({ path, value: ref.value }));
      const indices = [];
      for (const [index, item] of items.entries()) {
        if (text && !fields2?.some((path) => fold(read(item, path)).includes(text))) continue;
        if (criteria.some(({ path, value }) => value !== "" && value != null && (typeof value === "object" || read(item, path) !== value))) continue;
        indices.push(index);
      }
      let by = fixed;
      if (sortBy) {
        const value = sortBy.value;
        if (value != null) {
          try {
            if (typeof value !== "string") throw Error();
            if (value.trim()) by = order(value.trim());
          } catch {
            warn(host, "Invalid sort field, using source order");
          }
        }
      }
      if (by) {
        const { path, direction } = by;
        indices.sort((a, b) => compare(read(items[a], path), read(items[b], path), direction));
      }
      return indices;
    }
    return { inputs: refs.values(), select, report, count };
  }

  // src/blocks.ts
  var aliases = /* @__PURE__ */ new WeakMap();
  var inserted = /* @__PURE__ */ new WeakMap();
  function removeItem(el, ref) {
    const position = ref.path[ref.path.length - 1];
    if (typeof position !== "object") return warn(el, "x-remove needs a row alias");
    const list = new Ref(ref.state, ref.path.slice(0, -1));
    if (Array.isArray(list.value)) list.value = copyList(list.value, position.index);
  }
  function templateFor(el, directive) {
    if (el instanceof HTMLTemplateElement) return el;
    const template = document.createElement("template");
    const copy = Element.prototype.cloneNode.call(el, true);
    for (const name of [directive, "x-key", "slot", ...listAttributes]) {
      const value = attr(el, name);
      if (value !== null) template.setAttribute(name, value);
      Element.prototype.removeAttribute.call(copy, name);
    }
    template.content.append(copy);
    Element.prototype.replaceWith.call(el, template);
    inserted.set(template, template.parentNode);
    return template;
  }
  var modifiers = listAttributes.map((name) => "[" + name + "]").join(",");
  function anchorFor(el) {
    const each = attr(el, "x-for") !== null;
    const branch = attr(el, "x-if") !== null;
    if (!each && Element.prototype.matches.call(el, modifiers)) warn(el, "List modifiers require x-for on the same element");
    if (!each && !branch) return;
    if (each && branch) {
      warn(el, "Nest x-if inside x-for on a separate element");
      return;
    }
    return templateFor(el, each ? "x-for" : "x-if");
  }
  function block(host, resolve, cleanup, mount, unmount2) {
    const template = host.content.firstElementChild;
    if (!template || host.content.childElementCount !== 1 || Element.prototype.matches.call(template, "[x-if],[x-for]")) {
      return warn(host, "Expected one root element without x-if or x-for inside the template");
    }
    const create = () => document.importNode(template, true);
    function insert(node, before) {
      const parent = host.parentElement;
      const move = Element.prototype.moveBefore;
      if (move && Reflect.get(Node.prototype, "parentNode", node) === parent) move.call(parent, node, before);
      else Node.prototype.insertBefore.call(parent, node, before);
      if (Reflect.get(Node.prototype, "parentNode", node) === parent) inserted.set(node, parent);
    }
    function discard(node) {
      unmount2(node);
      Element.prototype.remove.call(node);
    }
    const branch = attr(host, "x-if");
    if (branch !== null) {
      const check = condition(host, branch, resolve);
      if (!check) return;
      let node;
      cleanup(check.ref.subscribe(() => {
        if (!document.contains(host)) return;
        if (check.test()) {
          if (node && document.contains(node)) return;
          const created = node = create();
          insert(created, host);
          if (node === created) mount(created);
        } else if (node) {
          const old = node;
          node = void 0;
          discard(old);
        }
      }));
      cleanup(() => {
        if (node) discard(node);
      });
      return;
    }
    const parts = attr(host, "x-for").trim().split(/\s+in\s+/);
    const [name, path] = parts;
    if (!name || !namePattern.test(name) || !path || parts.length !== 2) {
      return warn(host, 'Expected x-for="item in items"');
    }
    const list = resolve(path);
    if (!list) return;
    const key = attr(host, "x-key")?.trim();
    if (key !== void 0 && (!pathPattern.test(key) || key.split(".")[0] !== name)) {
      return warn(host, "x-key must reference the row alias");
    }
    const keyPath = key?.split(".").slice(1);
    let rows = /* @__PURE__ */ new Map();
    let view;
    if (host.matches(modifiers)) {
      try {
        view = listView(host, list, resolve, () => rows.size);
      } catch (error) {
        if (error instanceof Error && error.message) warn(host, error.message);
        return;
      }
    }
    let initials;
    function clear() {
      const previous = rows;
      rows = /* @__PURE__ */ new Map();
      initials = void 0;
      for (const row of previous.values()) discard(row.el);
    }
    function invalid(message) {
      clear();
      if (!rows.size && document.contains(host)) view?.report();
      warn(host, message);
    }
    function keyAt(items, index) {
      if (!keyPath) return rowKey(items, index);
      const id = read(items[index], keyPath);
      if (typeof id === "string" || typeof id === "number") return id;
    }
    function intact() {
      for (const row of rows.values()) if (!document.contains(row.el)) return false;
      return true;
    }
    const render2 = (items, editedRow) => {
      if (!document.contains(host)) return;
      if (!Array.isArray(items)) return invalid("x-for requires a list");
      if (!view && editedRow !== void 0 && items.length === rows.size) {
        const id = keyAt(items, editedRow);
        if (id !== void 0 && rows.get(id)?.index === editedRow && intact()) return;
      }
      const keyError = "Each x-key must be a unique string or number";
      if (view) {
        const all = /* @__PURE__ */ new Map();
        for (const [index, item] of items.entries()) {
          const id = keyAt(items, index);
          if (id === void 0 || all.has(id)) return invalid(keyError);
          all.set(id, initials?.has(id) ? initials.get(id) : item);
        }
        initials = all;
      }
      const next = /* @__PURE__ */ new Map();
      for (const index of view?.select(items) ?? items.keys()) {
        const id = keyAt(items, index);
        if (id === void 0 || next.has(id)) return invalid(keyError);
        const row = rows.get(id) ?? { el: create(), index, key: id, keyPath, initial: initials ? initials.get(id) : items[index] };
        row.index = index;
        next.set(id, row);
      }
      const previous = rows;
      rows = next;
      for (const [id, row] of previous) if (!next.has(id)) discard(row.el);
      if (rows !== next || !document.contains(host)) return;
      let before = host;
      for (const row of [...next.values()].reverse()) {
        const needsMount = !document.contains(row.el);
        if (needsMount) aliases.set(row.el, { name, list, row });
        if (Reflect.get(Node.prototype, "parentNode", before) !== host.parentElement) before = host;
        if (Reflect.get(Node.prototype, "nextSibling", row.el) !== before) insert(row.el, before);
        if (!document.contains(host)) return;
        if (needsMount && aliases.get(row.el)?.row === row) mount(row.el);
        if (rows !== next || !document.contains(host)) return;
        if (Reflect.get(Node.prototype, "parentNode", row.el) === host.parentElement) before = row.el;
      }
      view?.report();
    };
    let ready = false;
    cleanup(list.subscribe((items, edit) => {
      if (ready) render2(items, edit);
    }));
    if (view) for (const input of view.inputs) {
      cleanup(input.subscribe(() => {
        if (ready) render2(list.value);
      }));
    }
    if (view?.count) cleanup(view.count.subscribe(() => {
      if (ready && document.contains(host)) view.report();
    }));
    cleanup(clear);
    ready = true;
    render2(list.value);
  }

  // src/calc.ts
  var calculated = /* @__PURE__ */ new WeakMap();
  function numeric(value) {
    return typeof value === "number" ? value : NaN;
  }
  function compile(source, resolve) {
    const tokens = source.match(/\{[^{}]*\}|[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|\S/g) ?? [];
    if (tokens.length > 128) throw Error("Too many tokens");
    const refs = /* @__PURE__ */ new Map();
    let at = 0;
    const take = (token) => {
      if (tokens[at] !== token) return false;
      at++;
      return true;
    };
    function expect(token) {
      if (!take(token)) throw Error("Expected " + token);
    }
    function path(token) {
      const name = token.startsWith("{") ? token.slice(1, -1) : token;
      if (!pathPattern.test(name)) throw Error("Expected a field");
      return name;
    }
    function reference(name) {
      const ref = refs.get(name) ?? resolve(name);
      if (!ref) throw Error("Unknown field " + name);
      refs.set(name, ref);
      return ref;
    }
    function atom(row) {
      if (take("-")) {
        const term = atom(row);
        return (item) => -term(item);
      }
      if (take("+")) return atom(row);
      if (take("(")) {
        const term = expression(row);
        expect(")");
        return term;
      }
      const token = tokens[at++] ?? "";
      if (/^[\d.]/.test(token)) {
        const n = Number(token);
        if (!Number.isFinite(n)) throw Error("Invalid number");
        return () => n;
      }
      if (take("(")) {
        if (token === "sum" && !row) {
          const list = reference(path(tokens[at++] ?? ""));
          const term = take(",") ? expression(true) : numeric;
          expect(")");
          return () => {
            const items = list.value;
            if (!Array.isArray(items)) return NaN;
            let total = 0;
            for (const item of items) total += term(item);
            return Number.isFinite(total) ? total : NaN;
          };
        }
        const left = expression(row);
        if (token === "min" || token === "max") {
          expect(",");
          const right = expression(row);
          expect(")");
          const fn = token === "min" ? Math.min : Math.max;
          return (item) => fn(left(item), right(item));
        }
        expect(")");
        if (token !== "abs" && token !== "floor" && token !== "ceil" && token !== "round") {
          throw Error("Unknown function");
        }
        return (item) => Math[token](left(item));
      }
      const name = path(token);
      if (row) {
        const fields2 = name.split(".");
        return (item) => numeric(read(item, fields2));
      }
      const ref = reference(name);
      return () => numeric(ref.value);
    }
    function expression(row, minimum = 1) {
      let term = atom(row);
      while (true) {
        const op = tokens[at] ?? "";
        const priority = op === "+" || op === "-" ? 1 : ["*", "/", "%"].includes(op) ? 2 : 0;
        if (priority < minimum) return term;
        at++;
        const left = term;
        const right = expression(row, priority + 1);
        term = (item) => {
          const a = left(item), b = right(item);
          const result = op === "+" ? a + b : op === "-" ? a - b : op === "*" ? a * b : op === "/" ? a / b : a % b;
          return Number.isFinite(result) ? result : NaN;
        };
      }
    }
    const run = expression(false);
    if (at !== tokens.length) throw Error("Unexpected token");
    return { run, refs };
  }
  function calculate(el, source, resolve, cleanup) {
    const name = attr(el, "x-as")?.trim();
    if (name !== void 0 && (!namePattern.test(name) || name === attr(el, "x-state")?.trim())) {
      return warn(el, "Choose a unique name for x-calc with x-as");
    }
    if (name && attr(el, "x-precision") !== null && attr(el, "x-text") === null) {
      return warn(el, 'Use x-precision="0" through "20" on a displayed calculation');
    }
    if (!name && Element.prototype.matches.call(el, "script,style,[x-text],[x-use]")) {
      return warn(el, "Use a dedicated text element for x-calc");
    }
    let formula;
    try {
      formula = compile(source, resolve);
    } catch (error) {
      return warn(el, "Invalid x-calc: " + error.message);
    }
    const state = name ? new State(name, "null") : void 0;
    const show = state ? void 0 : display(el, resolve, cleanup, true);
    if (!state && !show) return;
    if (state) {
      calculated.set(el, new Ref(state).asProp());
      cleanup(() => calculated.delete(el));
    }
    function render2() {
      const value = formula.run();
      const result = Number.isFinite(value) ? value || 0 : null;
      if (state) state.value = result;
      else show?.(result);
    }
    let ready = false;
    for (const ref of formula.refs.values()) cleanup(ref.subscribe(() => {
      if (ready) render2();
    }));
    ready = true;
    render2();
  }

  // src/persist.ts
  function declaration(el, name, raw, persist, previous, cleanup) {
    let key;
    let session = false;
    if (persist !== null) {
      const spec = persist.trim();
      session = /^session(?::|$)/.test(spec);
      const id = spec.replace(/^(?:local|session)(?::|$)/, "").trim() || name;
      key = "htmlx:" + id;
    }
    const same = previous?.name === name && previous.raw === raw;
    const reuse = same && (!key || previous.storageKey === key && previous.session === session);
    const state = reuse ? previous : new State(name, raw);
    state.storageKey = key;
    state.session = session;
    if (!key) return state;
    let storage;
    try {
      storage = session ? window.sessionStorage : window.localStorage;
    } catch {
      warn(el, "Storage unavailable for x-persist");
      return state;
    }
    if (!reuse) {
      try {
        const stored = storage.getItem(key);
        if (stored !== null) state.value = JSON.parse(stored);
      } catch {
        warn(el, "Could not restore x-persist data");
      }
    }
    const storageKey = key;
    let failed = false;
    state.save = () => {
      try {
        const value = state.confirmed;
        if (Object.is(value, state.initial)) storage.removeItem(storageKey);
        else storage.setItem(storageKey, JSON.stringify(value));
        failed = false;
      } catch {
        if (!failed) warn(el, "Could not save x-persist data");
        failed = true;
      }
    };
    cleanup(() => {
      state.save = void 0;
    });
    return state;
  }

  // src/components.ts
  var dom2 = Element.prototype;
  var instances = /* @__PURE__ */ new Map();
  var projected = /* @__PURE__ */ new WeakMap();
  var definition = "template[x-component]";
  function parentOf(el) {
    return Reflect.get(Node.prototype, "parentElement", el);
  }
  function callerOf(el) {
    return el instanceof HTMLSlotElement ? projected.get(el) : void 0;
  }
  function boundary(el) {
    const instance = instances.get(el);
    return instance?.template ? instance.props : void 0;
  }
  function scopeParent(el) {
    const parent = parentOf(el);
    if (!parent) return null;
    return callerOf(parent) ?? boundary(parent) ?? parent;
  }
  function storeParent(el) {
    const parent = parentOf(el);
    return parent && (callerOf(parent) ?? parent);
  }
  function find(name) {
    const el = document.querySelector('template[x-component="' + name + '"]');
    return el instanceof HTMLTemplateElement ? el : null;
  }
  function changedDefinition(el) {
    return dom2.matches.call(el, definition) || !!dom2.querySelector.call(el, definition);
  }
  function refreshDefinitions(roots) {
    for (const [el, instance] of instances) {
      const next = find(instance.name);
      if (instance.template !== next || next && instance.defaults !== attr(next, "x-props")) roots.add(el);
    }
  }
  function literals(el, props) {
    const raw = attr(el, "x-props");
    if (raw === null) return;
    try {
      const values = JSON.parse(raw);
      if (!values || typeof values !== "object" || Array.isArray(values)) throw new Error();
      for (const [key, value] of Object.entries(values)) {
        if (!namePattern.test(key)) warn(el, 'Invalid prop name "' + key + '"');
        else props.set(key, new Ref(new State(key, JSON.stringify(value))).asProp());
      }
    } catch {
      warn(el, "x-props expects a JSON object");
    }
  }
  function properties(el, template, resolve) {
    const props = /* @__PURE__ */ new Map();
    literals(template, props);
    literals(el, props);
    const bindings2 = attr(el, "x-bind");
    if (bindings2 !== null) {
      for (const pair of bindings2.split(",")) {
        const [key, path = key, extra] = pair.split(":").map((s) => s.trim());
        if (!key || !namePattern.test(key) || !path || extra !== void 0) {
          warn(el, 'Expected x-bind="prop: path, other"');
          continue;
        }
        const source = resolve(path);
        if (source) props.set(key, source.asProp());
      }
    }
    return props;
  }
  function owner(el) {
    for (let node = parentOf(el); node; node = parentOf(node)) {
      const caller = callerOf(node);
      if (caller) node = caller;
      else if (boundary(node)) return node;
    }
  }
  function children(el) {
    return Array.from(Reflect.get(Node.prototype, "childNodes", el));
  }
  function render(el, fragment, scan2) {
    const elements = [...fragment.children];
    dom2.replaceChildren.call(el, fragment);
    for (const child of elements) {
      inserted.set(child, el);
      scan2(child);
    }
  }
  function project(slot, scan2) {
    if (projected.has(slot)) return;
    const host = owner(slot);
    if (!host) return;
    const supplied = instances.get(host).originals.filter((child) => child instanceof Element ? (attr(child, "slot") ?? "") === slot.name : child instanceof Text && !slot.name);
    if (!supplied.some((child) => child instanceof Element || child.textContent?.trim())) return;
    const fragment = document.createDocumentFragment();
    for (const child of supplied) fragment.append(Node.prototype.cloneNode.call(child, true));
    projected.set(slot, host);
    render(slot, fragment, scan2);
  }
  function restoreComponent(el, resetChildren2) {
    if (el instanceof HTMLSlotElement) projected.delete(el);
    const instance = instances.get(el);
    if (!instance) return;
    instances.delete(el);
    resetChildren2?.(el);
    dom2.replaceChildren.call(el, ...instance.originals);
    return instance.originals;
  }
  function component(el, resolve, scan2, resetChildren2) {
    if (el instanceof HTMLSlotElement) return project(el, scan2);
    const name = attr(el, "x-use")?.trim();
    if (name === void 0) return;
    if (!namePattern.test(name) || el instanceof HTMLTemplateElement || attr(el, "x-text") !== null) {
      restoreComponent(el, resetChildren2);
      return warn(el, "x-use needs a component name and a host without x-text");
    }
    const template = find(name);
    const current = instances.get(el);
    if (current?.name === name && current.template === template) {
      if (template) {
        current.props = properties(el, template, resolve);
        current.defaults = attr(template, "x-props");
      }
      return;
    }
    if (template) {
      for (let ancestor = owner(el); ancestor; ancestor = owner(ancestor)) {
        if (instances.get(ancestor)?.template === template) {
          restoreComponent(el, resetChildren2);
          return warn(el, 'Recursive component "' + name + '"');
        }
      }
    }
    resetChildren2(el, current ? "discard" : "restore");
    const originals2 = current?.originals ?? children(el);
    const props = template ? properties(el, template, resolve) : /* @__PURE__ */ new Map();
    instances.set(el, { name, template, props, defaults: template && attr(template, "x-props"), originals: originals2 });
    if (!template) {
      dom2.replaceChildren.call(el);
      return warn(el, 'Unknown component "' + name + '"');
    }
    render(el, document.importNode(template.content, true), scan2);
  }

  // src/http.ts
  var swaps = ["innerHTML", "outerHTML", "beforebegin", "afterbegin", "beforeend", "afterend", "delete", "none"];
  function swapMode(el) {
    const mode = attr(el, "x-swap") ?? "innerHTML";
    if (!swaps.includes(mode)) throw new Error("Unsupported x-swap");
    return mode;
  }
  function endpoint(raw, resolve) {
    if (!raw.trim()) throw new Error("Missing request URL");
    const base = new URL(raw, document.baseURI);
    const pathEnd = raw.split(/[?#]/, 1)[0].length;
    const url = new URL(raw.replace(/\{([^{}]*)\}/g, (_, path, offset) => {
      const value = resolve(path)?.value;
      if (value == null || typeof value === "object" || offset < pathEnd && (value === "." || value === "..")) {
        throw new Error("Expected a scalar URL parameter");
      }
      return encodeURIComponent(String(value));
    }), document.baseURI);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.origin !== base.origin) {
      throw new Error("Invalid request URL");
    }
    return url;
  }
  function fields(el, event) {
    if (el instanceof HTMLFormElement) {
      const submitter = event instanceof SubmitEvent ? event.submitter : null;
      return new FormData(el, submitter);
    }
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)) return;
    const data = new FormData();
    if (!el.name || el.disabled) return data;
    if (el instanceof HTMLInputElement && ["checkbox", "radio"].includes(el.type) && !el.checked) return data;
    if (el instanceof HTMLSelectElement && el.multiple) {
      for (const option of el.selectedOptions) data.append(el.name, option.value);
    } else if (el instanceof HTMLInputElement && el.type === "file") {
      for (const file of el.files ?? []) data.append(el.name, file);
    } else data.append(el.name, el.value);
    return data;
  }
  function formBody(el, data, event) {
    const submitter = event instanceof SubmitEvent ? event.submitter : null;
    const encoding = ((submitter && attr(submitter, "formenctype")) ?? attr(el, "enctype"))?.toLowerCase();
    if (encoding === "multipart/form-data") return data;
    const params = new URLSearchParams();
    for (const [name, value] of data) {
      if (typeof value !== "string") return data;
      params.append(name, value.replace(/\r\n?|\n/g, "\r\n"));
    }
    if (encoding === "text/plain") return Array.from(params, ([key, value]) => key + "=" + value + "\r\n").join("");
    return params;
  }
  function requestFor(el, method, raw, accept, resolve, signal, event) {
    const url = endpoint(raw, resolve);
    const local = url.origin === location.origin;
    if (!local && !(accept === "application/json" && method === "GET")) throw new Error("Only JSON reads can cross origins");
    const headers = new Headers({ Accept: accept });
    if (local) headers.set("X-HTMLX-Request", "true");
    const bodyPath = attr(el, "x-body");
    let body;
    if (bodyPath !== null) {
      const value = resolve(bodyPath)?.value;
      if (value === void 0 || method === "GET") throw new Error("Invalid x-body");
      body = JSON.stringify(value);
      headers.set("Content-Type", "application/json");
    } else {
      const data = fields(el, event);
      if (method === "GET") {
        for (const [key, value] of data ?? []) {
          if (typeof value === "string") url.searchParams.append(key, value);
        }
      } else if (data) body = formBody(el, data, event);
    }
    return new Request(url, {
      method,
      headers,
      body,
      signal,
      mode: local ? "same-origin" : "cors",
      credentials: "same-origin"
    });
  }
  function mediaType(response) {
    return response.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase() ?? "";
  }
  async function jsonValue(response, pick) {
    const type = mediaType(response);
    if (type !== "application/json" && !type.endsWith("+json")) throw new Error("Expected JSON");
    let value = await response.json();
    if (pick !== null) {
      if (!pathPattern.test(pick)) throw new Error("Invalid x-pick path");
      value = read(value, pick.split("."));
    }
    if (value === void 0) throw new Error("Missing x-pick field");
    return value;
  }
  async function htmlContent(response) {
    if (mediaType(response) !== "text/html" || new URL(response.url).origin !== location.origin) {
      throw new Error("Expected same-origin HTML");
    }
    const container = document.createElement("template");
    container.innerHTML = await response.text();
    rejectScripts(container.content);
    return container.content;
  }
  function rejectScripts(fragment) {
    for (const node of fragment.querySelectorAll("*")) {
      if (Element.prototype.matches.call(node, "script, iframe, object, embed, base, meta[http-equiv]")) {
        throw new Error("Unsupported active content");
      }
      for (const name of Element.prototype.getAttributeNames.call(node)) {
        if (/^on/i.test(name)) throw new Error("Inline handlers are unsupported");
      }
      if (node instanceof HTMLTemplateElement) rejectScripts(node.content);
    }
  }
  function swap(target, mode, content) {
    if (mode === "delete") return Element.prototype.remove.call(target);
    if (!content || mode === "none") return;
    const dom5 = Element.prototype;
    switch (mode) {
      case "innerHTML":
        dom5.replaceChildren.call(target, content);
        break;
      case "outerHTML":
        dom5.replaceWith.call(target, content);
        break;
      case "beforebegin":
        dom5.before.call(target, content);
        break;
      case "afterbegin":
        dom5.prepend.call(target, content);
        break;
      case "beforeend":
        dom5.append.call(target, content);
        break;
      case "afterend":
        dom5.after.call(target, content);
        break;
    }
  }

  // src/live.ts
  var feeds = /* @__PURE__ */ new Map();
  function options(el) {
    const poll = attr(el, "x-poll")?.trim();
    const url = attr(el, "x-sse")?.trim();
    const event = attr(el, "x-sse-event")?.trim();
    if (poll !== void 0 && (!/^\d+$/.test(poll) || Number(poll) < 100 || Number(poll) > 2147483647)) {
      throw Error("x-poll expects 100 to 2147483647 milliseconds");
    }
    if (event !== void 0 && (url === void 0 || !/^[\w.:-]+$/.test(event) || ["open", "error"].includes(event))) {
      throw Error("Use x-sse-event with x-sse and a valid message name");
    }
    let endpoint2;
    if (url !== void 0) {
      const parsed = new URL(url, document.baseURI);
      if (!url || /[{}#\\\x00-\x1f]/.test(url) || !/^https?:$/.test(parsed.protocol) || parsed.origin !== location.origin || parsed.username || parsed.password) {
        throw Error("x-sse needs a literal same-origin HTTP URL");
      }
      endpoint2 = parsed.href;
    }
    return { interval: Number(poll ?? 0), endpoint: endpoint2, event: event ?? "message" };
  }
  function subscribe(url, event, refresh, open, failed) {
    let feed = feeds.get(url);
    if (!feed) {
      feed = { source: new EventSource(url), users: 0 };
      feeds.set(url, feed);
    }
    feed.users++;
    const source = feed.source;
    const error = () => failed(source.readyState === EventSource.CLOSED);
    source.addEventListener(event, refresh);
    source.addEventListener("open", open);
    source.addEventListener("error", error);
    if (source.readyState === EventSource.OPEN) open();
    return () => {
      source.removeEventListener(event, refresh);
      source.removeEventListener("open", open);
      source.removeEventListener("error", error);
      if (--feed.users === 0) {
        source.close();
        feeds.delete(url);
      }
    };
  }
  function connectLive(el, control, guard, hooks, cleanup) {
    const { interval, endpoint: endpoint2, event } = options(el);
    const original = attr(el, "data-live");
    let mode = "paused";
    let stopped = false;
    let away = false;
    let offline = !navigator.onLine;
    let dirty = false;
    let queued = false;
    let timer;
    let disconnect;
    function status(next) {
      mode = next;
      Element.prototype.setAttribute.call(el, "data-live", next);
    }
    function allowed2() {
      return !stopped && !control.paused && !away && !offline && !document.hidden && document.contains(el) && (!guard || guard.test());
    }
    function enabled() {
      return mode !== "paused" && allowed2();
    }
    function clearTimer() {
      window.clearTimeout(timer);
      timer = void 0;
    }
    function begin() {
      if (mode === "polling") clearTimer();
      dirty = false;
    }
    function refresh() {
      if (!enabled()) return;
      dirty = true;
      if (hooks.busy() || queued) return;
      queued = true;
      queueMicrotask(() => {
        queued = false;
        if (dirty && enabled() && !hooks.busy()) hooks.read();
      });
    }
    function settled() {
      if (!enabled() || hooks.busy()) return;
      if (dirty) return refresh();
      if (mode === "polling" && timer === void 0) timer = window.setTimeout(refresh, interval);
    }
    function opened() {
      if (!enabled()) return;
      clearTimer();
      status("live");
      refresh();
    }
    function failed(closed = false) {
      if (!enabled()) return;
      const first = mode === "connecting";
      if (closed) {
        disconnect?.();
        disconnect = void 0;
      }
      if (first) clearTimer();
      status(interval ? "polling" : closed ? "error" : "retrying");
      if (first) refresh();
      else settled();
    }
    function suspend() {
      clearTimer();
      dirty = false;
      disconnect?.();
      disconnect = void 0;
      status("paused");
      hooks.abort();
    }
    function sync() {
      if (stopped) return;
      if (!allowed2()) return suspend();
      if (mode !== "paused") return;
      if (!endpoint2) {
        status("polling");
        return refresh();
      }
      status("connecting");
      timer = window.setTimeout(failed, Math.min(interval || 2e3, 2e3));
      try {
        disconnect = subscribe(endpoint2, event, refresh, opened, failed);
      } catch {
        failed(true);
      }
    }
    function pause() {
      control.paused = true;
      suspend();
    }
    function reload() {
      control.paused = false;
      if (endpoint2 && !disconnect && mode !== "paused") suspend();
      if (mode === "paused") return sync();
      if (!enabled()) return;
      if (mode === "connecting") failed();
      else hooks.read();
    }
    const listeners = [
      [document, "visibilitychange", sync],
      [window, "pagehide", () => {
        away = true;
        sync();
      }],
      [window, "pageshow", () => {
        away = false;
        sync();
      }],
      [window, "offline", () => {
        offline = true;
        sync();
      }],
      [window, "online", () => {
        offline = false;
        sync();
      }]
    ];
    for (const [target, name, fn] of listeners) target.addEventListener(name, fn);
    cleanup(() => {
      stopped = true;
      clearTimer();
      disconnect?.();
      for (const [target, name, fn] of listeners) target.removeEventListener(name, fn);
      if (original === null) Element.prototype.removeAttribute.call(el, "data-live");
      else Element.prototype.setAttribute.call(el, "data-live", original);
    });
    if (guard) cleanup(guard.ref.subscribe(sync));
    else sync();
    return { enabled, connecting: () => mode === "connecting", begin, settled, refresh, pause, reload };
  }

  // src/requests.ts
  var channels = /* @__PURE__ */ new WeakMap();
  var pending = /* @__PURE__ */ new Set();
  var outputs = /* @__PURE__ */ new WeakMap();
  function overlaps(a, b) {
    if (!a || !b) return false;
    if (a === b) return true;
    if (a instanceof Element && b instanceof Element) {
      return Node.prototype.contains.call(a, b) || Node.prototype.contains.call(b, a);
    }
    if (!(a instanceof Ref && b instanceof Ref) || a.state !== b.state) return false;
    return overlapsPath(a.path, b.path);
  }
  function delay(el, name, fallback) {
    const raw = attr(el, name);
    if (raw === null) return fallback;
    const ms = Number(raw);
    if (!Number.isSafeInteger(ms) || ms < 0 || ms > 2147483647) throw new Error("Invalid " + name);
    return ms;
  }
  function defaultEvent(el, method) {
    if (el instanceof HTMLFormElement) return "submit";
    if (el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) return "change";
    if (el instanceof HTMLInputElement && !["button", "submit", "image"].includes(el.type)) return "change";
    if (el instanceof HTMLButtonElement || el instanceof HTMLAnchorElement) return "click";
    return method === "GET" ? "load" : "click";
  }
  function restore(el, name, initial) {
    if (initial === null) Element.prototype.removeAttribute.call(el, name);
    else Element.prototype.setAttribute.call(el, name, initial);
  }
  function optimisticValue(el, source, find2) {
    const path = source ? source.match(/^\{([^{}]+)\}$/)?.[1]?.trim() : attr(el, "x-body")?.trim();
    if (source && (!path || !pathPattern.test(path))) return initialValue(source);
    const value = path ? find2(path)?.value : void 0;
    if (value === void 0) throw new Error("Supply x-body, a literal or a {state} value for x-optimistic");
    return value;
  }
  function register(el, directive, find2, resolve, cleanup, previous, automatic) {
    const method = directive.slice(2).toUpperCase();
    const raw = attr(el, directive);
    const watched = attr(el, "x-watch");
    const optimistic = attr(el, "x-optimistic")?.trim();
    const trigger = watched === null ? defaultEvent(el, method) : el instanceof HTMLFormElement ? "load submit" : "load";
    const events = new Set((attr(el, "x-on") ?? trigger).trim().split(/\s+/));
    const when = attr(el, "x-when");
    const outputName = attr(el, "x-as")?.trim();
    const selector2 = attr(el, "x-target")?.trim();
    const pick = attr(el, "x-pick");
    const reading = method === "GET";
    let output;
    let local;
    if (outputName && selector2 === void 0) {
      output = find2(outputName, true);
      if (!output && optimistic === void 0 && namePattern.test(outputName)) {
        local = previous?.state.name === outputName ? previous : { state: new State(outputName, "[]") };
        outputs.set(el, local);
        output = new Ref(local.state);
      }
    }
    const status = new Ref(new State("status", "idle"));
    const busy = attr(el, "aria-busy");
    const initial = attr(el, "data-request");
    let current;
    let disposed = false;
    function phase(state) {
      restore(el, "aria-busy", state === "loading" ? "true" : busy);
      restore(el, "data-request", state === "idle" ? initial : state);
      status.value = state;
    }
    const channel = { status, cancel: () => current?.cancel() };
    channels.set(el, channel);
    cleanup(() => {
      disposed = true;
      current?.cancel();
      restore(el, "aria-busy", busy);
      restore(el, "data-request", initial);
      outputs.delete(el);
      channels.delete(el);
    });
    return () => {
      if (automatic && (!reading || optimistic !== void 0)) {
        if (el instanceof HTMLFormElement) listen(el, "submit", (e) => e.preventDefault(), cleanup);
        return warn(el, "Live updates need x-get without x-optimistic");
      }
      if (watched !== null && !reading) {
        if (el instanceof HTMLFormElement) listen(el, "submit", (e) => e.preventDefault(), cleanup);
        return warn(el, "Use x-watch with x-get or a local action");
      }
      const guard = when === null ? void 0 : condition(el, when, resolve);
      let watcher = void 0;
      let live;
      let deferredWatch;
      function abort() {
        deferredWatch = void 0;
        watcher?.cancel();
        current?.cancel();
      }
      function liveRead() {
        const read2 = () => run(void 0, false, true);
        if (deferredWatch) deferredWatch(read2);
        else read2();
      }
      function run(event, mounting = false, background = false) {
        if (event?.type === "submit" || event?.type === "click") event.preventDefault();
        if (disposed || !document.contains(el) || event instanceof InputEvent && event.isComposing) return;
        if (automatic && !live?.enabled()) return;
        if (current && !reading) return;
        abort();
        live?.begin();
        if (when !== null && !guard?.test()) return;
        if (!validate(el, event)) return live?.settled();
        let request;
        let target;
        let mode;
        let wait;
        let timeout;
        let preview;
        const commit = captureWatch(watcher ? el : void 0);
        const controller = new AbortController();
        try {
          if (selector2 !== void 0 && outputName !== void 0) throw new Error("Choose x-as or x-target");
          if (optimistic !== void 0 && (reading || !output?.writable)) {
            throw new Error("x-optimistic needs a write request with an existing writable x-as field");
          }
          if (outputName !== void 0 && !output?.writable) throw new Error("Invalid x-as destination");
          if (pick !== null && !output) throw new Error("x-pick needs x-as");
          if (selector2 !== void 0) {
            target = selector2 === "this" ? el : document.querySelector(selector2) ?? void 0;
            if (!target) throw new Error("Missing x-target");
          }
          mode = swapMode(el);
          if (attr(el, "x-swap") !== null && !target) throw new Error("x-swap needs x-target");
          wait = delay(el, "x-delay", 0);
          timeout = delay(el, "x-timeout", 3e4);
          const accept = output ? "application/json" : target && mode !== "delete" && mode !== "none" ? "text/html" : "*/*";
          request = requestFor(el, method, raw, accept, resolve, controller.signal, event);
          if (optimistic !== void 0 && output) {
            preview = output.state.preview(output.path, optimisticValue(el, optimistic, find2));
          }
        } catch (error) {
          phase("error");
          warn(el, error instanceof Error ? error.message : "Invalid request");
          live?.settled();
          return;
        }
        if (mounting && local?.loaded?.url === request.url && local.loaded.pick === pick) {
          return phase(local.loaded.result);
        }
        const destination = output ?? (mode === "none" ? void 0 : target);
        const conflicts = [...pending].filter((op) => overlaps(op.destination, destination));
        const writer = conflicts.find((op) => op.writing || background);
        if (writer) {
          if (!watcher && !live) return;
          const after = writer.after ?? (writer.after = /* @__PURE__ */ new Set());
          const resume = () => {
            if (current === waiting) commit(() => run(event, false, background));
          };
          const waiting = { destination, writing: false, cancel() {
            after.delete(resume);
            current = void 0;
            if (!disposed) phase("idle");
          } };
          current = waiting;
          after.add(resume);
          phase("loading");
          return;
        }
        for (const op of conflicts) op.cancel(true);
        if (local) local.loaded = void 0;
        let timer;
        function finish(result, apply) {
          if (current !== operation) return;
          window.clearTimeout(timer);
          current = void 0;
          pending.delete(operation);
          if (apply) {
            try {
              commit(apply);
            } catch {
              result = "error";
            }
          }
          if (preview) commit(() => preview.finish(false));
          operation.after?.forEach((resume) => queueMicrotask(resume));
          if (!disposed && !current) {
            phase(result);
            live?.settled();
          }
        }
        function cancel(preempted = false) {
          if (preempted && live) {
            deferredWatch = commit;
            live.refresh();
          }
          controller.abort();
          finish("idle");
        }
        const operation = { destination, cancel, writing: !reading };
        current = operation;
        pending.add(operation);
        phase("loading");
        if (current !== operation) return;
        try {
          preview?.apply();
        } catch (error) {
          finish("error");
          return warn(el, error instanceof Error ? error.message : "Invalid optimistic update");
        }
        if (preview && disposed) return warn(el, "The preview removed its request. Use x-show or x-disabled to keep it mounted");
        if (current !== operation) return;
        async function send() {
          if (current !== operation) return;
          if (timeout) timer = window.setTimeout(() => {
            controller.abort();
            finish("error");
          }, timeout);
          try {
            const response = await fetch(request, automatic ? { cache: "no-cache" } : void 0);
            if (!response.ok) return finish("error");
            const noContent = response.status === 204 || response.status === 205;
            const data = output && !noContent ? await jsonValue(response, pick) : void 0;
            const content = target && !noContent && mode !== "delete" && mode !== "none" ? await htmlContent(response) : void 0;
            if (current !== operation) return;
            if (!document.contains(el) || target && !document.contains(target)) return finish("idle");
            const empty2 = data === null || data === "" || Array.isArray(data) && !data.length || content && !content.childElementCount && !content.textContent?.trim();
            const result = empty2 ? "empty" : "success";
            finish(result, () => {
              if (preview) preview.finish(true, data);
              else if (output && data !== void 0) output.value = data;
              if (target) swap(target, mode, content);
              if (local && reading && !current) local.loaded = { url: request.url, pick, result };
            });
          } catch {
            finish("error");
          }
        }
        if (wait) timer = window.setTimeout(send, wait);
        else void send();
      }
      for (const event of events) {
        if (event === "load" && reading) continue;
        if (!customEvent.test(event) && !["click", "dblclick", "input", "change", "submit"].includes(event)) {
          return warn(el, "Invalid request event " + event);
        }
      }
      if (watched !== null) {
        watcher = watch(el, watched, resolve, cleanup, [output], (mount) => {
          if (live?.connecting()) deferredWatch = captureWatch(el);
          else run(void 0, mount);
        }, { guard: guard?.test, invalidate: () => {
          live?.begin();
          current?.cancel();
        } });
        if (!watcher) return;
        channel.cancel = abort;
      }
      if (automatic) {
        if (when !== null && !guard) return;
        try {
          live = connectLive(el, automatic, guard, { busy: () => !!current, abort, read: liveRead }, cleanup);
        } catch (error) {
          watcher?.cancel();
          if (el instanceof HTMLFormElement) listen(el, "submit", (e) => e.preventDefault(), cleanup);
          return warn(el, error instanceof Error ? error.message : "Invalid live updates");
        }
        channel.cancel = live.pause;
        channel.reload = live.reload;
      } else if (reading) channel.reload = () => run();
      for (const event of events) {
        if (event === "load" && live) continue;
        if (event === "load" && watcher) watcher.load();
        else if (event === "load") queueMicrotask(() => run(void 0, true));
        else listen(el, event, run, cleanup);
      }
    };
  }
  function connectFeedback(el, control, cleanup) {
    const flags2 = feedback.filter((name) => attr(el, name) !== null);
    if (!control && !flags2.length) return;
    let owner2 = el;
    while (owner2 && !channels.has(owner2)) {
      const parent = scopeParent(owner2);
      owner2 = parent instanceof Element ? parent : null;
    }
    const channel = owner2 && channels.get(owner2);
    if (!channel) return warn(el, "Request feedback needs a surrounding request");
    if (flags2.length > 1 || flags2.length && attr(el, "x-show") !== null) {
      return warn(el, "Use one visibility condition per element");
    }
    const flag = flags2[0];
    if (flag && (el instanceof HTMLElement || el instanceof SVGElement)) {
      visibility(el, { ref: channel.status, test: () => channel.status.value === flag.slice(2) }, cleanup);
    }
    if (control) {
      const trigger = control === "reload" ? channel.reload : channel.cancel;
      if (!trigger) return warn(el, "x-reload is available for GET requests");
      listen(el, "click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        trigger();
      }, cleanup);
    }
  }

  // src/router.ts
  var dom3 = Element.prototype;
  var empty = '{"path":"","params":{},"query":{},"hash":""}';
  function pathParts(path) {
    return path === "/" ? [] : path.replace(/\/$/, "").slice(1).split("/");
  }
  function decode(raw) {
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  function definitions(host) {
    const routes = [];
    const children2 = Reflect.get(dom3, "children", host);
    for (const template of children2) {
      const pattern = attr(template, "x-route")?.trim();
      if (pattern === void 0) continue;
      const parts = pathParts(pattern);
      const keys = parts.filter((p) => p.startsWith(":")).map((p) => p.slice(1));
      if (!(template instanceof HTMLTemplateElement) || pattern !== "*" && (!pattern.startsWith("/") || /[?#*]/.test(pattern) || parts.includes("") || keys.some((key) => !namePattern.test(key)) || new Set(keys).size !== keys.length)) {
        warn(template, "Use a template with an absolute x-route path or *");
        continue;
      }
      const root = template.content.firstElementChild;
      if (!root || template.content.childElementCount !== 1 || dom3.matches.call(root, "template,[x-for],[x-if]")) {
        warn(template, "A route needs one root element. Nest x-if and x-for inside it");
        continue;
      }
      routes.push({ template, pattern, parts });
    }
    return routes.sort((a, b) => {
      if (a.pattern === "*" || b.pattern === "*") return Number(a.pattern === "*") - Number(b.pattern === "*");
      for (let i = 0; i < Math.min(a.parts.length, b.parts.length); i++) {
        const diff = Number(a.parts[i].startsWith(":")) - Number(b.parts[i].startsWith(":"));
        if (diff) return diff;
      }
      return a.parts.length - b.parts.length;
    });
  }
  function match(routes, path) {
    const parts = pathParts(path).map(decode);
    for (const route of routes) {
      if (route.pattern === "*") return { route, params: {} };
      if (parts.length !== route.parts.length) continue;
      const params = /* @__PURE__ */ Object.create(null);
      const matched = route.parts.every((part, i) => {
        if (!part.startsWith(":")) return decode(part) === parts[i];
        params[part.slice(1)] = parts[i];
        return !!parts[i];
      });
      if (matched) return { route, params };
    }
  }
  function localURL(path) {
    let url;
    try {
      url = new URL(path, document.baseURI);
    } catch {
      return;
    }
    if (/^https?:$/.test(url.protocol) && url.origin === location.origin && !url.username && !url.password) return url;
  }
  function restore2(el, key, value) {
    if (attr(el, key) === value) return;
    if (value === null) dom3.removeAttribute.call(el, key);
    else dom3.setAttribute.call(el, key, value);
  }
  function eligible(link) {
    const target = attr(link, "target") ?? document.querySelector("base[target]")?.getAttribute("target");
    return attr(link, "href") !== null && !link.hasAttribute("download") && !/(?:^|\s)external(?:\s|$)/i.test(link.rel) && (!target || target.toLowerCase() === "_self") && !!localURL(link.href);
  }
  function samePath(left, right) {
    if (left === right) return true;
    const a = pathParts(left), b = pathParts(right);
    return a.length === b.length && a.every((part, i) => decode(part) === decode(b[i]));
  }
  var Router = class {
    constructor(mount, unmount2) {
      this.mount = mount;
      this.unmount = unmount2;
      this.host = null;
      this.title = "";
      this.revision = 0;
      this.state = new State("route", empty);
      this.ref = new Ref(this.state).asProp();
      this.links = /* @__PURE__ */ new Map();
      this.historyChanged = () => {
        if (this.host || this.url) this.refresh();
      };
      this.click = (event) => {
        if (!this.host || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !(event.target instanceof Element)) return;
        const link = dom3.closest.call(event.target, "a[x-link]");
        if (!(link instanceof HTMLAnchorElement) || !this.links.has(link) || !eligible(link)) return;
        const replace2 = link.hasAttribute("x-replace");
        if (!replace2 && link.hash && link.pathname === location.pathname && link.search === location.search) return;
        if (this.navigate(link.href, { replace: replace2 })) event.preventDefault();
      };
    }
    start() {
      this.state.value = this.state.initial;
      document.addEventListener("click", this.click);
      window.addEventListener("popstate", this.historyChanged);
      window.addEventListener("hashchange", this.historyChanged);
    }
    stop() {
      this.revision++;
      document.removeEventListener("click", this.click);
      window.removeEventListener("popstate", this.historyChanged);
      window.removeEventListener("hashchange", this.historyChanged);
      const host = this.host;
      this.host = null;
      this.url = void 0;
      this.clear();
      if (host) document.title = this.title;
    }
    refresh() {
      const host = document.querySelector("[x-router]");
      if (!host && !this.host && !this.url) return;
      if (!this.host) this.title = document.title;
      const replaced = host !== this.host;
      if (replaced) this.clear();
      this.host = host;
      const url = new URL(location.href);
      this.render(url, host ? match(definitions(host), url.pathname) : void 0, false, replaced && !!host);
    }
    // Only move authored templates into a component or structural clone.
    retire(el) {
      if (el === this.host) this.clear();
    }
    clear() {
      const view = this.view;
      this.view = this.active = void 0;
      if (view) {
        this.unmount(view);
        dom3.remove.call(view);
      }
    }
    render(url, found, focus = false, replaced = false) {
      const revision = ++this.revision;
      const host = this.host;
      const stale = () => revision !== this.revision || host && !document.contains(host);
      const template = found?.route.template;
      const changed = replaced || this.active?.template !== template || this.active?.pattern !== found?.route.pattern || this.url?.pathname !== url.pathname || this.url.search !== url.search || this.view && !document.contains(this.view);
      if (changed) this.clear();
      if (stale()) return;
      const update = changed || this.url?.hash !== url.hash;
      this.url = url;
      if (update) {
        this.state.value = {
          path: url.pathname,
          params: found?.params ?? {},
          query: Object.fromEntries(url.searchParams),
          hash: decode(url.hash.slice(1))
        };
      }
      if (stale() || template && template.parentElement !== host) return;
      const title = template ? attr(template, "x-title") ?? this.title : this.title;
      if (document.title !== title) document.title = title;
      if (template && host && !this.view) {
        const view = document.importNode(template.content.firstElementChild, true);
        this.active = found.route;
        this.view = view;
        inserted.set(view, host);
        Node.prototype.insertBefore.call(host, view, template);
        if (this.view !== view || this.host !== host || !document.contains(view)) return;
        this.mount(view);
        if (stale()) return;
      }
      for (const link of this.links.keys()) this.mark(link);
      if (focus && this.view) {
        const fragment = url.hash && document.getElementById(decode(url.hash.slice(1)));
        if (fragment) fragment.scrollIntoView();
        else if (changed) {
          if (this.view instanceof HTMLElement) {
            if (attr(this.view, "tabindex") === null) dom3.setAttribute.call(this.view, "tabindex", "-1");
            HTMLElement.prototype.focus.call(this.view, { preventScroll: true });
          }
          window.scrollTo(0, 0);
        }
      }
    }
    navigate(path, options2 = {}) {
      if (!this.host || !document.contains(this.host) || attr(this.host, "x-router") === null) return false;
      const url = localURL(path);
      if (!url) return false;
      const found = match(definitions(this.host), url.pathname);
      if (!found) return false;
      if (url.href !== location.href) {
        try {
          if (options2.replace) history.replaceState(history.state, "", url);
          else history.pushState(null, "", url);
        } catch {
          return false;
        }
      }
      this.render(url, found, true);
      return true;
    }
    mark(link) {
      const current = this.host && this.url && eligible(link) && samePath(link.pathname, this.url.pathname) && (!link.search || link.search === this.url.search) && (!link.hash || link.hash === this.url.hash);
      restore2(link, "aria-current", !this.host ? this.links.get(link) ?? null : current ? "page" : null);
    }
    hrefChanged(link) {
      if (this.links.has(link)) this.mark(link);
    }
    link(el, resolve, cleanup) {
      const pattern = attr(el, "x-link")?.trim();
      if (pattern === void 0) return;
      if (!(el instanceof HTMLAnchorElement)) return warn(el, "Use x-link on an anchor");
      const original = attr(el, "href");
      const current = attr(el, "aria-current");
      this.links.set(el, current);
      cleanup(() => {
        this.links.delete(el);
        if (pattern) restore2(el, "href", original);
        restore2(el, "aria-current", current);
      });
      if (!pattern) return this.mark(el);
      const paths = [...pattern.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]);
      const refs = paths.map(resolve);
      if (!/^\/(?![\\/])/.test(pattern) || /[\\\n\r\t]/.test(pattern) || /[{}]/.test(pattern.replace(/\{[^{}]*\}/g, "")) || refs.some((r) => !r)) {
        this.links.delete(el);
        restore2(el, "href", null);
        restore2(el, "aria-current", null);
        return warn(el, "Expected an absolute path with optional {state} fields in x-link");
      }
      const pathEnd = pattern.split(/[?#]/, 1)[0].length;
      const update = () => {
        let i = 0;
        let valid = true;
        const href = pattern.replace(/\{[^{}]*\}/g, (_, offset) => {
          const value = refs[i++].value;
          if (value != null && typeof value !== "object" && (offset >= pathEnd || value !== "")) {
            try {
              return encodeURIComponent(String(value));
            } catch {
            }
          }
          valid = false;
          return "";
        });
        const collapsed = pathParts(href.split(/[?#]/, 1)[0]).some((part) => ["", ".", ".."].includes(decode(part)));
        restore2(el, "href", valid && !collapsed && localURL(href) ? href : null);
        this.mark(el);
      };
      if (!refs.length) update();
      for (const ref of refs) cleanup(ref.subscribe(update));
    }
  };

  // src/htmlx.ts
  var scopes = /* @__PURE__ */ new WeakMap();
  var stores = /* @__PURE__ */ new WeakMap();
  var router = new Router(scan, unmount);
  var bindings = /* @__PURE__ */ new Map();
  var dom4 = Element.prototype;
  function lookup(el, path, declaring = false) {
    if (!pathPattern.test(path)) return;
    const [name, ...fields2] = path.split(".");
    for (let node = el; node; ) {
      const state = scopes.get(node);
      if (state && state.name === name) return new Ref(state, fields2);
      const derived = calculated.get(node);
      if (derived && derived.state.name === name) return derived.child(...fields2);
      const output = outputs.get(node)?.state;
      if (output && output.name === name) return new Ref(output, fields2);
      const alias = aliases.get(node);
      if (alias && alias.name === name) return alias.list.child(alias.row, ...fields2);
      const parent = scopeParent(node);
      if (parent instanceof Map) {
        const prop = parent.get(name);
        if (prop) return prop.child(...fields2);
        break;
      }
      node = parent;
    }
    if (name === "route" && running && (!declaring || fields2.length)) return router.ref.child(...fields2);
    if (name === "store" && fields2.length) {
      const [key, ...rest] = fields2;
      for (let node = el; node; node = storeParent(node)) {
        const store = stores.get(node);
        if (store && store.name === key) return new Ref(store, rest);
      }
    }
  }
  function release(el, mode = "restore") {
    const binding = bindings.get(el);
    bindings.delete(el);
    binding?.presentation?.forEach((dispose) => dispose());
    binding?.attributes?.forEach((dispose) => dispose());
    if (mode !== "rebind") restoreAttributes(el, mode === "discard");
    binding?.cleanup.forEach((dispose) => dispose());
  }
  function resolver(target) {
    return (path) => {
      const ref = lookup(target, path.trim());
      if (!ref) warn(target, 'Unknown state "' + path + '"');
      return ref;
    };
  }
  function updatePresentation(el, binding, resolve = resolver(el)) {
    binding.presentation?.forEach((dispose) => dispose());
    binding.presentation = void 0;
    presentation(el, resolve, (dispose) => (binding.presentation ?? (binding.presentation = [])).push(dispose));
  }
  function updateAttributes(el, binding, resolve = resolver(el)) {
    binding.attributes?.forEach((dispose) => dispose());
    binding.attributes = void 0;
    if (dom4.matches.call(el, boundSelector)) {
      bindAttributes(el, resolve, (dispose) => (binding.attributes ?? (binding.attributes = [])).push(dispose));
    } else restoreAttributes(el);
  }
  function unmount(root, mode = "discard") {
    const elements = [root, ...dom4.querySelectorAll.call(root, "*")];
    for (const el of elements.reverse()) {
      router.retire(el);
      release(el, mode);
      restoreComponent(el);
      aliases.delete(el);
      scopes.delete(el);
      stores.delete(el);
    }
  }
  function resetChildren(el, mode = "discard") {
    router.retire(el);
    const children2 = Reflect.get(dom4, "children", el);
    for (const child of [...children2]) unmount(child, mode);
  }
  function bind(el) {
    const previousOutput = outputs.get(el);
    const previousLive = bindings.get(el)?.live;
    const active2 = dom4.matches.call(el, selector);
    const structural = dom4.matches.call(el, "[x-if],[x-for]");
    release(el, active2 && !structural ? "rebind" : "restore");
    if (!active2) {
      restoreComponent(el, resetChildren);
      scopes.delete(el);
      stores.delete(el);
      return;
    }
    if (dom4.matches.call(el, "[x-text]")) restoreComponent(el, resetChildren);
    if (!(el instanceof HTMLTemplateElement) && structural) {
      restoreComponent(el, resetChildren);
      resetChildren(el, "restore");
    }
    const host = anchorFor(el);
    const target = host ?? el;
    const binding = { cleanup: [] };
    const add = (fn) => binding.cleanup.push(fn);
    const resolve = resolver(target);
    bindings.set(target, binding);
    if (host) {
      scopes.delete(el);
      stores.delete(el);
      block(host, resolve, add, scan, unmount);
      return;
    }
    const { name, store, raw, action, method, control } = parse(el);
    const persist = dom4.getAttribute.call(el, "x-persist");
    if (!name && !store && persist !== null) warn(el, "x-persist requires x-state or x-store");
    if (name) scopes.set(el, declaration(el, name, raw, persist, scopes.get(el), add));
    else scopes.delete(el);
    if (store) stores.set(el, declaration(el, store, raw, persist, stores.get(el), add));
    else stores.delete(el);
    const formula = dom4.getAttribute.call(el, "x-calc");
    if (formula !== null) {
      if (method) warn(el, "Put x-calc and requests on separate elements");
      else calculate(el, formula, resolve, add);
    }
    if (method && liveAttributes.some((key) => dom4.hasAttribute.call(el, key))) {
      binding.live = previousLive ?? { paused: false };
    }
    const activate = method && register(
      el,
      method,
      (path, declaring) => lookup(el, path, declaring),
      resolve,
      add,
      previousOutput,
      binding.live
    );
    updateAttributes(el, binding, resolve);
    connect(el, action, resolve, add, (ref) => removeItem(el, ref));
    updatePresentation(el, binding, resolve);
    connectFeedback(el, control, add);
    router.link(el, resolve, add);
    activate?.();
    component(el, resolve, scan, resetChildren);
  }
  function scan(root) {
    if (!document.contains(root)) return unmount(root);
    const elements = [root, ...dom4.querySelectorAll.call(root, selector)];
    for (const el of elements) if (document.contains(el)) bind(el);
  }
  var feedbackSelector = feedback.map((name) => "[" + name + "]").join(",");
  var boundSelector = domAttributes.map((name) => "[" + name + "]").join(",");
  var observer = new MutationObserver((records) => {
    const roots = /* @__PURE__ */ new Set();
    const internal = /* @__PURE__ */ new Set();
    const individual = /* @__PURE__ */ new Set();
    const changedAttributes = /* @__PURE__ */ new Set();
    let definitionsChanged = false;
    let routesChanged = false;
    for (const record of records) {
      if (record.type === "attributes") {
        const el = record.target;
        if (linkAttributes.includes(record.attributeName)) {
          if (el instanceof HTMLAnchorElement) router.hrefChanged(el);
          continue;
        }
        if (["x-route", "x-router", "x-title"].includes(record.attributeName)) routesChanged = true;
        if (el instanceof HTMLTemplateElement && ["x-component", "x-props"].includes(record.attributeName)) {
          definitionsChanged = true;
        }
        if (record.attributeName === "x-use" && !dom4.matches.call(el, "[x-use]") && document.contains(el)) {
          const restored = restoreComponent(el, resetChildren);
          for (const child of restored ?? []) if (child instanceof Element) inserted.set(child, el);
        }
        if (!dom4.matches.call(el, selector)) {
          release(el, document.contains(el) ? "restore" : "discard");
          scopes.delete(el);
          stores.delete(el);
        }
        if (domAttributes.includes(record.attributeName)) changedAttributes.add(el);
        else if (record.attributeName === "x-class" || record.attributeName === "x-show" && !dom4.matches.call(el, feedbackSelector)) individual.add(el);
        else roots.add(el);
      }
      for (const node of [...record.removedNodes, ...record.addedNodes]) {
        if (!(node instanceof Element) || internal.has(node)) continue;
        if (!routesChanged && (dom4.matches.call(node, "[x-router],[x-route]") || dom4.querySelector.call(node, "[x-router]"))) routesChanged = true;
        if (!definitionsChanged && changedDefinition(node)) definitionsChanged = true;
        if (inserted.has(node) && inserted.get(node) === parentOf(node)) internal.add(node);
        else roots.add(node);
      }
    }
    for (const el of internal) inserted.delete(el);
    if (definitionsChanged) refreshDefinitions(roots);
    for (const el of /* @__PURE__ */ new Set([...individual, ...changedAttributes])) {
      if (!document.contains(el)) continue;
      let node = el;
      while (node && !roots.has(node)) node = parentOf(node);
      if (node) continue;
      const binding = bindings.get(el);
      if (!binding) bind(el);
      else if (!dom4.matches.call(el, "[x-if],[x-for]")) {
        if (individual.has(el)) updatePresentation(el, binding);
        if (changedAttributes.has(el)) updateAttributes(el, binding);
      }
    }
    for (const root of roots) {
      let parent = parentOf(root);
      while (parent && !roots.has(parent)) parent = parentOf(parent);
      if (!parent) scan(root);
    }
    if (routesChanged) router.refresh();
  });
  var running = false;
  var linkAttributes = ["href", "target", "download", "rel"];
  function start() {
    if (running) return;
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", start, { once: true });
      return;
    }
    running = true;
    observer.observe(document, { childList: true, subtree: true, attributeFilter: [...attributes, ...linkAttributes] });
    router.start();
    initializeWatches(() => {
      scan(document.documentElement);
      router.refresh();
    });
  }
  function stop() {
    document.removeEventListener("DOMContentLoaded", start);
    observer.disconnect();
    router.stop();
    for (const el of bindings.keys()) {
      release(el);
      restoreComponent(el, resetChildren);
      scopes.delete(el);
      stores.delete(el);
    }
    running = false;
  }
  function get(el, name) {
    return lookup(el, name)?.value;
  }
  function set(el, name, value) {
    const ref = lookup(el, name);
    if (!ref) throw new ReferenceError('HTMLX cannot find state "' + name + '"');
    ref.value = value;
  }
  var api = { start, stop, get, set, navigate: router.navigate.bind(router) };
  if (!Object.prototype.hasOwnProperty.call(window, "HTMLX")) {
    window.HTMLX = api;
    start();
  }
})();
}
