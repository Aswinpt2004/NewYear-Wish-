# MY NEW YEAR GARDEN

A two-player 3D New Year garden: a live countdown to midnight, a twelve-candle cake, fireworks that spell the year, and private wishes, photos and a letter.

[New Year garden](http://localhost:3000/) · [Original anniversary garden](http://localhost:3000/anniversary)

Aswin and Kunjii join from two devices or two independent browser profiles. Each controls a real player. Both should open the same route. Locally, progress and chat save separately in `newyear.sqlite` and `anniversary.sqlite`, and session registration uses the latter for both modes. When `REDIS_URL` is set (as it is on Vercel with the Upstash for Redis integration), the world, chat, session logins, presence and loose props are shared in Redis instead, so any number of server instances stay in sync.

## Run locally

On this computer, double-click **Start Garden.cmd** if the server is stopped. Leave its window open. If you changed client code, rebuild first. For a fresh installation, use Node 24 and pnpm.

```sh
pnpm install --frozen-lockfile
npm run setup
npm run build
npm start
```

Use `npm run dev` for local development. Setup preserves configured secrets and existing personal files. Anyone who opens the link picks a character; there are no codes or passwords. For a second device on the same trusted network, open the host computer's LAN address on port 3000. Use HTTPS for real remote access and microphone support.

To welcome a different year, change `NEW_YEAR` in `shared/newyear.ts` and the title in `index.html`.

The personal starter files `server/templates/newyear.json`, `server/templates/newyear-letter.json` and the optional `server/templates/goodnight.json` are not in this repository. After cloning, put your own copies there, or put them in the data directory, before starting the server.

## What to do together

- Select **Step Into 2027**. Choose **Kunjii** or **Aswin** to play as that character. On desktop, walk with WASD or arrow keys, use Shift to walk faster and E to interact. On a phone drag the left joystick. Drag the scene to rotate, scroll to zoom. Settings has quality, reduced motion, fullscreen where available, and sign out.
- Open **Explore** to visit the gift room, wishes, album or Kunjii's letter immediately. The same objects are in the world. Tap any balloon to pop it, or press F beside one. Walk up to a gift box and press F, or tap it, to cut the ribbon and find a little gift. Both players see every pop and present. Explore lists the 11 little gifts and can blow up new balloons. Edit the little gifts in `shared/treats.ts`; they are public, so keep them free of private details. Only opened card and gift numbers save locally on each device. The secret gift lock is a playful reveal, not an access restriction.
- Use the camera button for a private virtual picture. Stand close and still to pose or take a candid shot while interacting. Both players receive a photo rendered by their own device. Open the thumbnail to save it before taking another or leaving. Pictures are not uploaded.
- The heart button opens wave, hug, hold hands and dance actions when both characters are online. Accept an invitation on the other device. The inviting player leads when walking hand in hand. Release hands before using the table.
- Approach the cake together. Either player can light the 12 candles, one for each month. Music plays unless muted or paused. Kunjii makes a wish and blows out the candles, then both select **Cut together**. Feed each other cake by pressing E beside it, as many times as you like; a fresh slice follows every two bites. The ceremony is persistent.
- To replay the celebration, either player can choose **Settings → Reset New Year → Reset for both**. Both characters return to the entrance. The cake, balloons, gift boxes, gifts, wishes and finale start over. Offline devices catch up when they rejoin. Chat, photos, settings and anniversary progress stay intact.
- Walk around the table and through the arch to the lake. Each player sits, then either starts the 42-second fireworks show. It can be replayed from the bench.
- Death by Chocolate waits on its own table to the left of the path to the lake. Stand there together and press E to feed the other a spoonful. Either can go first, the bowl empties over eight shared spoonfuls, then it can be filled again.
- Lunch waits on the table to the left of the cake, across from the letter. Walk up and press E to sit down to mandi rice, chicken curry and pazham pori, alone or together. The plate empties over eight bites (`shared/lunch.ts`); then have some more or stand up.
- End the day lying in the flowers under the paper lanterns, to the left of the bench. Press E to lie down, alone or together, then select **Say good night**. You share one pair of earphones, and once both of you have an earbud, "Theeraa Theeraa" fades in slowly, in step on both devices. It plays in the background from YouTube (`NIGHT_SONG` in `shared/rest.ts`), so it needs internet access. If the browser blocks it, a small video appears; tap it once and it hides again. A lullaby plays until then. The lanterns go out, a shooting star passes and tonight's note appears. **Wake up in the garden** works at any time.
- Use the speech bubble for shared chat. Voice is opt-in on both devices. It needs localhost or HTTPS, permission and a browser that supports WebRTC.

## Add your own memories

Edit these UTF-8 files in the private data directory (`.data` locally). Reopen the panel after saving. Rejoin after changing the song. The New Year characters use custom 3D faces, hair and clothing with textures generated in the browser. The reference photo is not bundled with the game. Keep custom text out of the templates, public directory and client source.

| Private file | What to edit |
| --- | --- |
| `newyear.json` | Exactly 12 wishes (`reasons`, January to December), chronological gallery, six eggs (the retired hidden notes, no longer shown but still required), gifts, music. Replace bracketed placeholders, especially the food and inside joke, and review sample messages. |
| `newyear-letter.json` | Edit salutation, paragraphs and signature. Set ready to true to remove the sample label. Only Kunjii's authenticated session can read this file. |
| `goodnight.json` | A `notes` list of short good night messages. One is shown per night, in order, then the list repeats. The note changes at 00:00 UTC (5:30 am in India). To replace the YouTube song, set `music` to a song file name in `photos/`. Without this file the garden shows a few plain notes. |
| `photos/` | Place personal images, voice, video and music here. Set gallery photo fields to filenames like `childhood.jpg`. Set music to a short browser-decodable song filename, or leave empty for the built-in music box. Use filenames only. |
| `letter.json` | Original anniversary letter. The original public anniversary captions remain in `src/content.ts`. |

Set `gifts.lockFinal` to false to reveal both gifts in any order. `gifts.memories` and `gifts.recording` are no longer shown but still required. Large custom songs use extra memory while decoding. Do not share the entire data folder, which contains session data, test material and chat.

## Deployment

Run one persistent Node instance with WebSocket upgrade support, a durable writable volume and an HTTPS reverse proxy. The Dockerfile runs as the node user and expects volume `/data`. The app generates sample New Year files if absent. Supply the following through the host's private runtime secret settings.

```dotenv
NODE_ENV=production
HOST=0.0.0.0
PORT=3000
DATA_DIR=/data
PUBLIC_URL=https://your-private-garden.example
COOKIE_SECURE=true
SESSION_SECRET=<new long random secret, at least 32 characters>
```

Use the actual HTTPS origin without a subpath. **Anyone with the link can enter as either character, including opening the letter, photos and chat, so share the link only with each other.** Signed server-registered sessions last up to 30 days. Sign out using **Leave the garden** on shared devices. Change SESSION_SECRET and restart to invalidate all sessions.

The opening artwork, greeting, names and frontend code are visible to visitors. Personal media, chat, New Year configuration and the letter use authenticated routes. Protect the entire host with an additional access gate if the greeting itself must also be hidden. Never serve the project root, development server, or data folder as a public directory. Copy the private JSON files and needed media separately to the volume. Do not commit personal content or bake it into a container. Stop the server or use a SQLite-aware backup before copying live databases.

The optional voice feature uses STUN when enabled. Restrictive networks may need a relay. Configure TURN_URL (comma-separated), TURN_USERNAME and TURN_CREDENTIAL on the server. Authenticated clients receive relay settings on voice opt-in. Use only scoped relay credentials.

### Vercel

`vercel.json` enables the Express framework preset and Fluid compute, so the whole Node server runs as one Vercel Function that also accepts Socket.IO WebSocket upgrades. The Vite build writes the site to `public/`, which Vercel serves from its CDN.

Connect **Upstash for Redis** from the Vercel Marketplace. The integration adds `REDIS_URL` (and its `KV_*` aliases) to the project, and the server switches to the shared mode automatically. Store the world, chat, sessions and presence as Redis keys under a prefix chosen per Vercel environment, so Preview and Production never share a garden. Set `REDIS_KEY_PREFIX` to choose another prefix. Do not use the Upstash REST variables (`KV_REST_API_*`) in client code; the server uses the TLS `REDIS_URL` connection and its Lua scripts.

Set these variables in **Vercel → Project → Settings → Environment Variables** for the environments you deploy, and never prefix them with `NEXT_PUBLIC_` or `VITE_`:

```dotenv
SESSION_SECRET=<new long random secret, at least 32 characters>
PUBLIC_URL=https://<your-production-domain>   # Production only, no path
COOKIE_SECURE=true                            # Production and Preview
SUPABASE_URL=https://<project>.supabase.co    # optional, private photos only
SUPABASE_SECRET_KEY=<secret key from Project Settings, API Keys>   # optional
```

`PUBLIC_URL` is checked against the browser's Origin for logins, sockets and socket messages; leave it unset in Preview so each preview uses its own address. `COOKIE_SECURE=true` requires HTTPS, which Vercel provides. Changing `SESSION_SECRET` signs everyone out.

The New Year files and photos are excluded from the repository, so the server reads them from a private Supabase Storage bucket. Put the same two Supabase values in your local `.env` and run `npm run upload`. It creates a private `garden` bucket and uploads the JSON files and the media they refer to. Run it again after editing, then redeploy, because running instances keep the copies they have already downloaded. Set `SUPABASE_BUCKET` in both places to use another bucket name. Files are still served only through the authenticated routes, and files already in the data directory take priority.

Without Supabase, `NEWYEAR_CONTENT_JSON` and `NEWYEAR_LETTER_JSON` can hold the complete contents of the two New Year files, but not photos. `GOODNIGHT_JSON` is optional. They are ignored when Supabase is configured.

#### How the shared garden behaves on Vercel

- Every change (actions, invitations, chat, props, presence) goes through short atomic Redis scripts. Two players on different function instances act on the same serialized state, so simultaneous actions cannot overwrite each other or happen twice.
- Server instances share events over Redis pub/sub. Movement is batched per connection so a walking player uses roughly 12 Redis commands per second instead of 18.
- Vercel closes a WebSocket when its function reaches the maximum duration (300 s on Hobby; up to 800 s on Pro). Socket.IO reconnects automatically, the server sends the current world and chat again, and an online player is kept present for a short 10-second grace so the partner never sees a brief reconnect as leaving. The "Reconnecting" notice only appears if the reconnect takes more than a couple of seconds.
- A player whose connection really ends becomes offline once that grace lapses, on whichever instance their partner is connected to.
- Upstash's free plan includes 500K commands and 10 GB of bandwidth each month, which is ample for two people; check the Upstash console for current usage. Vercel's Hobby plan includes Fluid compute usage, but remember that an open WebSocket keeps one function instance provisioned while it is connected.

Without `REDIS_URL`, the same server runs in the original single-instance SQLite mode. That mode is used for local development and the integration tests, and by the Dockerfile. It is not reliable on Vercel because each instance gets its own `/tmp`.

## New Year graphics

The New Year scene runs locally in Three.js. The sky, lake, fabric, stone and wood textures are generated in the browser. Playing requires no Higgsfield connection or additional model downloads.

In Settings, **Low** uses contact shadows and simpler planting. **Medium** adds environment reflections. **High** adds real-time shadows and denser foliage. All three use the detailed cake when you move close to the table. Choose **Gentler motion** to stop the water ripples and swaying branches.

## Verification

Run `npm test` for the Socket.IO, state, access and privacy integration suite, and `npm run build` for type checking and production output. Browser testing uses Chrome and a touch viewport with two independent sessions. Actual devices need WebGL 2. Try low detail for slower graphics.

When `REDIS_URL` is available (for example in `.env.development.local` or your shell), `tests/cluster.test.ts` also starts two server instances against a throwaway key prefix and checks cross-instance movement, chat, voice signals, props, invitations, simultaneous actions, presence grace and logout. It removes its own keys afterwards. Without `REDIS_URL` those tests are skipped and everything else still runs on SQLite.

For the optional two-browser rehearsal, install Playwright and Google Chrome. Run `node --import tsx tests/browser.mjs --built` after a production build. You can point PLAYWRIGHT_MODULE at an existing Playwright module URL. The script uses fake microphones and an independent database, tests keyboard and touch input, then stages positions for the shared interactions. It stores screenshots under a new private `.data/qa-newyear-*` folder.

Cormorant Garamond, Manrope, Great Vibes and Caveat are self-hosted with their licenses in `static/fonts`. The adaptive music is synthesized locally.
