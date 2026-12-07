# Engineering Unwrapped 2026

Your year with AI coding agents, told as a story of cards.

**Open it:** https://bohdanpodvirnyi.github.io/engineering-unwrapped/
**See a demo with made-up data:** https://bohdanpodvirnyi.github.io/engineering-unwrapped/wrapped.html?demo

## Privacy

All the work happens in your browser. The page reads your session files on your computer and does not upload them.

The page uses the network only for these items:

- Fonts from Google Fonts.
- The public [LiteLLM price table](https://github.com/BerriAI/litellm), to estimate list-price costs.

You do not install anything.

## Supported tools

| Tool | Folder to add |
|---|---|
| Claude Code | `~/.claude` |
| Codex | `~/.codex` |
| Pi | `~/.pi` |
| T3 Code | `~/.t3/userdata` |
| OpenClaw, Clawdbot, Moltbot | `~/.openclaw`, `~/.clawdbot`, `~/.moltbot` |
| Claude Desktop | `~/Library/Application Support/Claude` (macOS), `%APPDATA%\Claude` (Windows) |

You can add more than one folder, for example a second Claude Code config folder. The page reads only the session files for 2026. It ignores a file that it already has.

## How to use it

1. Open the page in a desktop browser.
2. Click **Add** next to a tool. The page copies the folder path for you.
3. In the folder dialog, go to the path. On macOS, press ⌘⇧G and paste the path.
4. Do steps 2 and 3 again for each tool that you use. You can also drag folders onto the page.
5. Click **Unwrap my 2026**.

Each card has two save buttons:

- **Save image** saves the card as a 1080×1920 PNG.
- **Save HTML** saves the full story as one HTML file. You can open it offline and share it.

## Browsers

- Chrome, Edge, Brave and Arc use the folder dialog of the operating system.
- Safari and Firefox use the browser's folder upload dialog.
- Chrome does not let a page open folders in `~/Library`. For Claude Desktop, drag the folder onto the page.
- T3 Code writes to its database while an agent runs, and a browser cannot read a file that changes during the read. If the T3 Code row says the database changed, quit T3 Code and add the folder again.

## How it works

- `web/index.html` and `web/app.js` find the session files and send them to background threads.
- `web/worker.js` and `web/parse.js` read each file as a stream and return a small summary. Memory use stays flat for any amount of data.
- `web/files.js` selects the folders and files to read. It also decompresses Codex `.jsonl.zst` files.
- `web/t3.js` reads the T3 Code SQLite database in place with [wa-sqlite](https://github.com/rhashimoto/wa-sqlite).
- `web/crunch.js` merges the summaries into the data for the cards.
- `web/wrapped.html` shows the cards.

## Run it locally

The page uses module workers, so it needs an HTTP server. It does not work from `file://`.

```sh
cd web
python3 -m http.server 8787 --bind 127.0.0.1
```

Then open http://127.0.0.1:8787.

## Tests

The tests use Playwright with your installed Chrome. Start the local server first.

```sh
cd test
npm install
npx playwright-core install webkit                     # only for e2e-webkit.mjs
node run.mjs ~/.claude ~/.codex --out /tmp/data.json   # parse in Node, no browser
node e2e.mjs /tmp/e2e ~/.claude ~/.codex               # full run in Chrome
node e2e-webkit.mjs /tmp/e2e-webkit ~/.claude ~/.codex # full run in WebKit
node shots.mjs /tmp/shots /tmp/data.json /tmp/e2e/unwrapped-2026.html  # screenshots; the saved HTML is optional
node democards.mjs /tmp/cards                          # save demo cards as PNG
node look.mjs /tmp/look                                # landing page and every demo card, for a design review
```

`make_demo.py` writes `web/demo.json`, the made-up data for the demo.

## Deploy

A push to `main` deploys the `web` folder to GitHub Pages. See `.github/workflows/pages.yml`.

## License

MIT. See `LICENSE`. The third-party files in `web/vendor` have their own MIT licenses. See `web/vendor/LICENSES.md`.
