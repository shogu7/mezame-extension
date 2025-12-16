// Background Service Worker pour Mezame Extension
// Gère l'authentification, les requêtes réseau et la synchronisation

const API_BASE_URL = 'https://api.mezame.app'; // À adapter

// Installation de l'extension
chrome.runtime.onInstalled.addListener((details) => {
    console.log('Mezame Extension installée', details);

    if (details.reason === 'install') {
        // Première installation
        chrome.storage.local.set({
            offlineQueue: [],
            siteConfig: getDefaultSiteConfig()
        });
    }
});

// Configuration par défaut pour les sites connus
function getDefaultSiteConfig() {
    return {
        'mangadex.org': {
            titleSelector: '.manga-title',
            chapterSelector: '.chapter-title'
        },
        'webtoons.com': {
            titleSelector: '.subj',
            chapterSelector: '._episodeTitle'
        },
        'asurascans.com': {
            titleSelector: '.entry-title',
            chapterSelector: '.entry-title'
        },
        'reaper-scans.com': {
            titleSelector: '.series-name',
            chapterSelector: '.chapter-title'
        }
        // Ajouter d'autres sites selon les besoins
    };
}

// Écouter les messages
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === 'pageChanged') {
        // Notifier que la page a changé (optionnel)
        console.log('Page changée:', request.data);
    }

    if (request.action === 'refreshToken') {
        handleRefreshToken().then(result => {
            sendResponse(result);
        });
        return true; // Indique une réponse asynchrone
    }

    if (request.action === 'syncOfflineQueue') {
        syncOfflineQueue().then(result => {
            sendResponse(result);
        });
        return true;
    }
});

// Rafraîchir le token JWT
async function handleRefreshToken() {
    try {
        const storage = await chrome.storage.local.get(['refreshToken']);

        if (!storage.refreshToken) {
            return { success: false, error: 'No refresh token' };
        }

        const response = await fetch(`${API_BASE_URL}/api/auth/refresh`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                refreshToken: storage.refreshToken
            })
        });

        if (!response.ok) {
            return { success: false, error: 'Refresh failed' };
        }

        const data = await response.json();

        await chrome.storage.local.set({
            token: data.token,
            refreshToken: data.refreshToken || storage.refreshToken
        });

        return { success: true, token: data.token };

    } catch (error) {
        console.error('Erreur refresh token:', error);
        return { success: false, error: error.message };
    }
}

// Synchroniser la queue hors ligne
async function syncOfflineQueue() {
    try {
        const storage = await chrome.storage.local.get(['offlineQueue', 'token']);
        const queue = storage.offlineQueue || [];
        const token = storage.token;

        if (!token) {
            return { success: false, error: 'Not authenticated' };
        }

        if (queue.length === 0) {
            return { success: true, processed: 0 };
        }

        let processed = 0;
        const remaining = [];

        for (const item of queue) {
            try {
                const response = await fetch(`${API_BASE_URL}/api/checkpoints`, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${token}`
                    },
                    body: JSON.stringify(item.payload)
                });

                if (response.ok) {
                    processed++;
                } else {
                    remaining.push(item);
                }
            } catch (error) {
                remaining.push(item);
            }
        }

        await chrome.storage.local.set({ offlineQueue: remaining });

        return { success: true, processed, remaining: remaining.length };

    } catch (error) {
        console.error('Erreur sync queue:', error);
        return { success: false, error: error.message };
    }
}

// Vérifier périodiquement la connexion et synchroniser
chrome.alarms.create('syncOfflineQueue', {
    periodInMinutes: 5
});

chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === 'syncOfflineQueue') {
        syncOfflineQueue().then(result => {
            if (result.success && result.processed > 0) {
                console.log(`Synchronisé ${result.processed} checkpoint(s)`);

                // Optionnel: notification
                chrome.notifications.create({
                    type: 'basic',
                    iconUrl: 'icons/icon48.png',
                    title: 'Mezame',
                    message: `${result.processed} checkpoint(s) synchronisé(s)`
                });
            }
        });
    }
});

// Écouter les changements de connexion
if (chrome.runtime && chrome.runtime.onConnect) {
    chrome.runtime.onConnect.addListener((port) => {
        console.log('Connected:', port.name);
    });
}

// Gérer les erreurs non capturées
self.addEventListener('error', (event) => {
    console.error('Background error:', event.error);
});

self.addEventListener('unhandledrejection', (event) => {
    console.error('Unhandled promise rejection:', event.reason);
});