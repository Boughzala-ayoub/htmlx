# HTMLX · One tap, two screens

[Video](htmlx.mp4) · [English captions](captions/english.vtt) · [Copy the examples](../README.md)

The video includes on-screen captions. The separate WebVTT file is available for reuse.

## 00:00 · At the counter

Sara's flat white is ready. One tap at the counter, and her order appears on the pickup screen.

*Two windows show the same board. The video focuses on the Making column in the first and Ready for pickup in the second. The barista clicks **Mark ready** on ticket 41, and Sara's order moves between columns.*

## 00:06 · HTMLX

Both screens run on HTMLX. You write HTML and CSS. One small script handles the updates.

## 00:15 · Load the script

Copy the script from the dist folder. Load it on your page with defer.

```html
<script src="htmlx.min.js" defer></script>
```

## 00:20 · Local state

Let's build a counter. Give this section a number called cups. Start at one. Show the number with `x-text`. Put `x-increment` on the button. Each click adds a cup. You can see what the button does right where you put it.

*The counter starts at one. Three clicks on **Add a cup** bring the total to four.*

## 00:34 · Server data

Now connect the queue. Point `x-get` at your orders API. Name the result with `x-as`. Then repeat a row for each drink with `x-for`.

*The example requests `/api/orders` and names the result `orders`. Four rows display each customer's name and drink.*

## 00:43 · Live updates

When the server announces a change, both screens fetch the latest orders. If the stream drops, `x-poll` checks every five seconds until it reconnects.

*Both windows receive an `orders` event from `/api/orders/events`. When the connection drops, the lines turn dashed and the status changes to Polling. The code sets `x-poll="5000"` as a fallback.*

## 00:53 · Offline storage

Local features work offline, too. Search for a print, add it to your basket, and reload. The basket remembers.

*Searching for `said` finds Sidi Bou Saïd. After a reload the basket still holds one $24 print.*

## 01:01 · Try it yourself

Try the counter by opening its HTML file. Or start the demo server, open two windows, and make Sara a coffee.

*Open [counter.html](../counter.html) locally, or run `node scripts/serve.mjs` from the repository root and open the [coffee queue](http://127.0.0.1:4173/coffee.html) in two windows.*

---

The video uses footage of the HTMLX demos, original illustrations and music, and a synthetic English voice generated locally with Kokoro.
