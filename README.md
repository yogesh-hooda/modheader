# ModHeader

Chrome extension for modifying HTTP request and response headers. Useful for local development, testing APIs, and debugging auth or CORS setups.

**Version:** 2.3.2.1 · **Manifest:** V3 · **License:** [MIT](LICENSE)

## Features

- Modify request and response headers
- Multiple profiles with enable/pause controls
- URL filters (regex) to limit where rules apply
- Cookie and redirect overrides
- Import / export profiles
- Cloud backup support
- Lock modifications to the current tab
- Works in incognito (spanning)

## Install (developer mode)

1. Clone this repository:
   ```bash
   git clone https://github.com/yogesh-hooda/modheader.git
   ```
2. Open Chrome and go to `chrome://extensions`
3. Enable **Developer mode**
4. Click **Load unpacked** and select the `src` folder

## Project structure

```
src/
  manifest.json      # Extension manifest (MV3)
  background.js      # Service worker / declarativeNetRequest rules
  popup.html         # Extension popup UI
  scripts/           # AngularJS + Material UI
  styles/            # CSS
  images/            # Icons and assets
```

## Permissions

| Permission | Why |
| --- | --- |
| `declarativeNetRequest` / `declarativeNetRequestWithHostAccess` | Apply header modifications |
| `storage` | Persist profiles locally |
| `tabs` | Tab-aware locking and URL filters |
| `contextMenus` | Right-click actions |
| `<all_urls>` | Apply rules across sites you choose |

## Development notes

- UI is built with AngularJS and Angular Material
- Header rewriting is driven by `declarativeNetRequest` rules in `background.js`
- No build step — edit files under `src/` and reload the extension in `chrome://extensions`

## License

MIT © yogesh-hooda
