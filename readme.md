# Manhwa Progress Saver — Extension (Manifest V3)

### Developer Mode Installation (Chrome / Edge / Brave / Firefox MV3 compatible)
1. Copy the extension folder to your computer.  
2. Open `chrome://extensions` (or `edge://extensions`).  
3. Enable **Developer mode**.  
4. Click **Load unpacked** and select the folder.

### Provided Files
- `manifest.json`  
- `content.js`  
- `background.js`  
- `popup.html`  
- `popup.js`  
- `utils.js` (helper functions)  
- `constants.js` (`API_BASE`)  
- `README`

### API Configuration
- The code uses `API_BASE` defined in `constants.js` and in `popup.js`/`background.js`. By default:  
- If your API is hosted elsewhere (e.g., `https://api.mydomain.com/api/`), update `API_BASE` in `constants.js` and in `popup.js` / `background.js`.

### Expected Endpoints (matching the provided backend)
- `POST ${API_BASE}auth/login` → body `{ identifier, password }` → response `{ ok: true, token }`  
- `GET ${API_BASE}manhwa` → returns an array of manhwa (fallback search)  
- `POST ${API_BASE}user/library` → body `{ manhwa_id, current_chapter, status }`  

### Search / Matching
- If your backend provides `GET /api/manhwa/search?q=...`, you can modify `background.js` to call that endpoint directly.  
- Otherwise, the extension fetches `GET /api/manhwa` and applies a local fuzzy match (token intersection + heuristic) to suggest matches.

### CORS
- To allow requests from the extension, configure CORS on your backend:  
- Example (Express + cors): `app.use(cors({ origin: true, credentials: true }));`  
- Or add `Access-Control-Allow-Origin: *` for local testing.

### Security
- JWTs are stored in `chrome.storage.local` (not accessible to web pages).  
- If a 401 error occurs, the extension removes the token and prompts for re-login.

### Development Tips
- Consider replacing the simple scoring with Levenshtein distance if needed (npm package at build time).  
- Limit `host_permissions` in production to the reading sites you want to support.  
- Add a `sites.js` file with domain-specific DOM rules to improve data extraction.
