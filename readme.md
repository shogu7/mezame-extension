Manhwa Progress Saver — extension (Manifest V3)
==============================================

Installation en mode développeur (Chrome / Edge / Brave / Firefox (compatible MV3 support)):
1. Copiez le dossier de l'extension sur votre machine.
2. Ouvrez chrome://extensions (ou edge://extensions).
3. Activez "Mode développeur".
4. Cliquez sur "Charger l’extension non empaquetée" et sélectionnez le dossier.

Fichiers fournis
- manifest.json
- content.js
- background.js
- popup.html
- popup.js
- utils.js (helpers)
- constants.js (API_BASE)
- README

Configuration API
- Le code utilise `API_BASE` défini dans constants.js et dans popup/background. Par défaut :
  `http://localhost:4000/api/`
- Si votre API est accessible à une autre URL (ex: https://api.mondomaine.tld/api/), remplacez la valeur de API_BASE dans constants.js et dans popup.js/background.js.

Endpoints attendus (conformes à votre backend fourni)
- POST ${API_BASE}auth/login  -> body { identifier, password } -> response { ok:true, token }
- GET ${API_BASE}manhwa -> retourne un tableau de manhwa (fallback search)
- POST ${API_BASE}user/library -> body { manhwa_id, current_chapter, status }

Recherche / matching
- Si votre backend expose `GET /api/manhwa/search?q=...`, vous pouvez adapter background.js pour appeler directement ce endpoint.
- Sinon l'extension fait `GET /api/manhwa` et applique un fuzzy match local (token intersection + heuristique) pour proposer des correspondances.

CORS
- Pour permettre les requêtes depuis l’extension, configurez le CORS sur le backend:
  - Exemple (Express + cors): 
    `app.use(cors({ origin: true, credentials: true }));`
  - Ou ajouter `Access-Control-Allow-Origin: *` pour tests locaux.

Sécurité
- Le JWT est stocké dans `chrome.storage.local` (non accessible aux pages web).
- En cas de 401 lors d'un appel, l'extension supprime le token et demande une reconnection.

Conseils d'évolution
- Remplacer le simple score par Levenshtein si besoin (npm package côté build).
- Limiter host_permissions en production aux domaines de sites de lecture que vous souhaitez supporter.
- Ajouter un fichier `sites.js` avec règles DOM spécifiques par domaine pour améliorer l'extraction.
