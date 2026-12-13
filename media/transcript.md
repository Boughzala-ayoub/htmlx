# HTMLX · One tap, two screens

[Video](htmlx.mp4) · [English captions](htmlx.en.vtt) · [Copy the examples](../README.md)

## 00:00 · At the counter

Sara's flat white is ready. One tap at the counter, and her order appears on the pickup screen.

*The barista clicks **Mark ready** on ticket 41. Sara's order moves from Making to Ready for pickup in a second window.*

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

*Both screens receive an `orders` event from `/api/orders/events`. The code sets `x-poll="5000"` as a fallback.*

## 00:53 · Offline storage

Local features work offline, too. Search for a print, add it to your basket, and reload. The basket remembers.

*Searching for `said` finds Sidi Bou Saïd. After a reload the basket still holds one $24 print.*

## 01:01 · Try it yourself

Try the counter by opening its HTML file. Or start the demo server, open two windows, and make Sara a coffee.

*Open [counter.html](../counter.html) locally, or follow the [demo server instructions](../README.md#run-the-coffee-queue).*

---

The video uses footage of the HTMLX demos, original illustrations and music, and a synthetic English voice generated locally with Kokoro.
