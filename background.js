const API_BASE_URL = 'https://api.mezame.app';

function storageGet(keys) {
    return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
}
function storageSet(obj) {
    return new Promise((resolve) => chrome.storage.local.set(obj, resolve));
}
function storageRemove(keys) {
    return new Promise((resolve) => chrome.storage.local.remove(keys, resolve));
}

chrome.runtime.onInstalled.addListener((details) => {
    console.log('Mezame Extension installée', details);
    if (details.reason === 'install') {
        storageSet({
            offlineQueue: [],
            siteConfig: getDefaultSiteConfig()
        });
    }
});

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
    };
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === 'pageChanged') {
        console.log('Page changée:', request.data);
    }

    if (request.action === 'refreshToken') {
        handleRefreshToken().then(result => sendResponse(result));
        return true;
    }

    if (request.action === 'syncOfflineQueue') {
        syncOfflineQueue().then(result => sendResponse(result));
        return true;
    }
});

async function handleRefreshToken() {
    try {
        const storage = await storageGet(['refreshToken']);
        if (!storage || !storage.refreshToken) {
            return { success: false, error: 'No refresh token' };
        }

        const response = await fetch(`${API_BASE_URL}/api/auth/refresh`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ refreshToken: storage.refreshToken })
        });

        if (!response.ok) return { success: false, error: 'Refresh failed' };
        const data = await response.json();
        await storageSet({
            token: data.token,
            refreshToken: data.refreshToken || storage.refreshToken
        });
        return { success: true, token: data.token };
    } catch (error) {
        console.error('Erreur refresh token:', error);
        return { success: false, error: error.message };
    }
}

async function syncOfflineQueue() {
    try {
        const storage = await storageGet(['offlineQueue', 'token']);
        const queue = storage.offlineQueue || [];
        const token = storage.token;

        if (!token) return { success: false, error: 'Not authenticated' };
        if (!queue.length) return { success: true, processed: 0 };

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
                if (response.ok) processed++;
                else remaining.push(item);
            } catch (error) {
                remaining.push(item);
            }
        }
        await storageSet({ offlineQueue: remaining });
        return { success: true, processed, remaining: remaining.length };
    } catch (error) {
        console.error('Erreur sync queue:', error);
        return { success: false, error: error.message };
    }
}

chrome.alarms.create('syncOfflineQueue', { periodInMinutes: 5 });
chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === 'syncOfflineQueue') {
        syncOfflineQueue().then(result => {
            if (result.success && result.processed > 0) {
                console.log(`Synchronisé ${result.processed} checkpoint(s)`);
                chrome.notifications && chrome.notifications.create({
                    type: 'basic',
                    iconUrl: 'icons/icon48.png',
                    title: 'Mezame',
                    message: `${result.processed} checkpoint(s) synchronisé(s)`
                });
            }
        });
    }
});

chrome.runtime.onConnect && chrome.runtime.onConnect.addListener((port) => {
    console.log('Connected:', port.name);
});

self.addEventListener && self.addEventListener('error', (event) => {
    console.error('Background error:', event.error);
});
self.addEventListener && self.addEventListener('unhandledrejection', (event) => {
    console.error('Unhandled promise rejection:', event.reason);
});
