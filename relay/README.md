# Nova Patrol Relay

A tiny Cloudflare Worker + SQLite-backed Durable Object that relays WebSocket
messages between two iPads (or browsers) in a 4-character Nova Patrol co-op
room. Runs on Cloudflare's free tier using the WebSocket Hibernation API.

## Deploy

```sh
cd relay
npx wrangler login
npx wrangler deploy
```

Copy the deployed `https://nova-patrol-relay.<your-subdomain>.workers.dev` URL,
replace `https://` with `wss://`, and set it in `game.js` (`RELAY_URL`) and
`vercel.json` (`connect-src`).
