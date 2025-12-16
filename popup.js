// popup.js - Mezame popup (login, detect, checkpoint)
const API_BASE_URL = 'http://localhost:4000/api/';

let currentUser = null;
let currentToken = null;
let detectedData = null;

/* --- helpers for chrome.storage (promise wrappers) --- */
function storageGet(keys) {
    return new Promise(resolve => chrome.storage.local.get(keys, resolve));
}
function storageSet(obj) {
    return new Promise(resolve => chrome.storage.local.set(obj, resolve));
}
function storageRemove(keys) {
    return new Promise(resolve => chrome.storage.local.remove(keys, resolve));
}

/* --- init --- */
document.addEventListener('DOMContentLoaded', async () => {
    bindUI();
    await checkAuthStatus();
    await checkOfflineQueue();
});

function bindUI() {
    const loginForm = document.getElementById('loginForm');
    if (loginForm) loginForm.addEventListener('submit', handleLogin);

    const logoutBtn = document.getElementById('logoutBtn');
    if (logoutBtn) logoutBtn.addEventListener('click', handleLogout);

    const checkpointBtn = document.getElementById('checkpointBtn');
    if (checkpointBtn) checkpointBtn.addEventListener('click', handleCheckpoint);

    ['manhwaTitle', 'chapterNumber'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.addEventListener('input', () => { hideMessage('errorMessage'); hideMessage('successMessage'); });
    });
}

/* --- auth status --- */
async function checkAuthStatus() {
    try {
        const storage = await storageGet(['token', 'user']);
        if (storage && storage.token && storage.user) {
            currentToken = storage.token;
            currentUser = storage.user;
            showMainView();
            await detectManhwa();
            return;
        }
    } catch (e) {
        console.error('checkAuthStatus error', e);
    }
    showLoginView();
}

/* --- login --- */
async function handleLogin(e) {
    e.preventDefault();
    const identifier = (document.getElementById('identifier') || {}).value?.trim() || '';
    const password = (document.getElementById('password') || {}).value || '';
    const loginBtn = document.getElementById('loginBtn');

    hideMessage('loginError');
    if (!identifier || !password) { showMessage('loginError', 'Veuillez remplir tous les champs.'); return; }

    if (loginBtn) { loginBtn.disabled = true; loginBtn.textContent = 'Connexion...'; }

    try {
        const res = await fetch(`${API_BASE_URL}auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ identifier, password })
        });

        if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            throw new Error(err.message || 'Identifiants incorrects');
        }

        const data = await res.json();
        await storageSet({ token: data.token, refreshToken: data.refreshToken, user: data.user });
        currentToken = data.token;
        currentUser = data.user;

        showMainView();
        await detectManhwa();
    } catch (err) {
        console.error('login error', err);
        showMessage('loginError', err.message || 'Erreur connexion');
    } finally {
        if (loginBtn) { loginBtn.disabled = false; loginBtn.textContent = 'Se connecter'; }
    }
}

/* --- logout --- */
async function handleLogout() {
    await storageRemove(['token', 'refreshToken', 'user']);
    currentToken = null;
    currentUser = null;
    showLoginView();
}

/* --- detect on active tab using chrome.scripting --- */
async function detectManhwa() {
    const statusBox = document.getElementById('detectionStatus');
    const infoBox = document.getElementById('manhwaInfo');
    if (statusBox) statusBox.classList.remove('hidden');
    if (infoBox) infoBox.classList.add('hidden');

    try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!tab || !tab.id) throw new Error('Impossible d\'accéder à l\'onglet actif');

        const results = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: () => {
                // injected function must be self-contained — simple detection
                const result = { title: '', chapter: '', url: window.location.href, confidence: 'low', manhwaId: null };
                const og = document.querySelector('meta[property="og:title"]');
                if (og && og.content) { result.title = og.content; result.confidence = 'medium'; }
                if (!result.title) {
                    const h1 = document.querySelector('h1, .series-title, .manga-title, .title');
                    if (h1 && h1.textContent) { result.title = h1.textContent.trim(); result.confidence = 'medium'; }
                }
                const match = window.location.href.match(/(?:chapter|chapitre|ch|ep)[^\d]*(\d+(?:\.\d+)?)/i);
                if (match) { result.chapter = match[1]; result.confidence = result.confidence === 'medium' ? 'high' : 'medium'; }
                return result;
            }
        });

        if (results && results[0] && results[0].result) {
            detectedData = results[0].result;
            displayDetectedInfo(detectedData);
        } else {
            displayDetectedInfo({ title: '', chapter: '', url: tab.url || '', confidence: 'low' });
        }
    } catch (e) {
        console.error('detectManhwa error', e);
        displayDetectedInfo({ title: '', chapter: '', url: window.location.href || '', confidence: 'error' });
    }

    if (statusBox) statusBox.classList.add('hidden');
    if (infoBox) infoBox.classList.remove('hidden');
}

/* --- display --- */
function displayDetectedInfo(data) {
    (document.getElementById('manhwaTitle') || {}).value = data.title || '';
    (document.getElementById('chapterNumber') || {}).value = data.chapter || '';
    (document.getElementById('currentUrl') || {}).value = data.url || '';
    if (data.manhwaId) document.getElementById('manhwaId')?.setAttribute('data-id', data.manhwaId);
}

/* --- checkpoint send / offline queue --- */
async function handleCheckpoint() {
    const title = (document.getElementById('manhwaTitle') || {}).value?.trim() || '';
    const chapter = (document.getElementById('chapterNumber') || {}).value?.trim() || '';
    const url = (document.getElementById('currentUrl') || {}).value?.trim() || '';
    const manhwaId = document.getElementById('manhwaId')?.getAttribute('data-id') || null;
    const checkpointBtn = document.getElementById('checkpointBtn');

    hideMessage('errorMessage'); hideMessage('successMessage');

    if (!title) { showMessage('errorMessage', 'Veuillez entrer un titre de manhwa'); return; }
    if (!chapter) { showMessage('errorMessage', 'Veuillez entrer un numéro de chapitre'); return; }

    if (checkpointBtn) { checkpointBtn.disabled = true; checkpointBtn.textContent = '⏳ Envoi...'; }

    const payload = {
        manhwaTitle: title,
        chapter: { raw: chapter, number: parseFloat(chapter) || null, slug: chapter.toLowerCase().replace(/\s+/g, '-') },
        currentUrl: url,
        progressTimestamp: new Date().toISOString()
    };
    if (manhwaId) payload.manhwaId = manhwaId;

    try {
        if (!navigator.onLine) throw new Error('OFFLINE');

        const res = await fetch(`${API_BASE_URL}checkpoints`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${currentToken}` },
            body: JSON.stringify(payload)
        });

        if (res.status === 401) {
            const refreshed = await refreshToken();
            if (refreshed) return handleCheckpoint();
            throw new Error('Session expirée, reconnectez-vous');
        }

        if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            throw new Error(err.message || 'Erreur lors de l\'enregistrement');
        }

        await res.json();
        showMessage('successMessage', '✅ Checkpoint enregistré avec succès!');
        await processOfflineQueue();
    } catch (err) {
        if (err && err.message === 'OFFLINE') {
            await saveToOfflineQueue(payload);
            showMessage('successMessage', '📦 Checkpoint sauvegardé localement (hors ligne)');
        } else {
            console.error('checkpoint error', err);
            showMessage('errorMessage', err.message || 'Erreur');
        }
    } finally {
        if (checkpointBtn) { checkpointBtn.disabled = false; checkpointBtn.textContent = '📍 Check-Point'; }
    }
}

/* --- token refresh, offline queue --- */
async function refreshToken() {
    try {
        const storage = await storageGet(['refreshToken']);
        if (!storage || !storage.refreshToken) return false;
        const res = await fetch(`${API_BASE_URL}auth/refresh`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken: storage.refreshToken })
        });
        if (!res.ok) return false;
        const data = await res.json();
        await storageSet({ token: data.token, refreshToken: data.refreshToken || storage.refreshToken });
        currentToken = data.token;
        return true;
    } catch (e) {
        console.error('refreshToken error', e);
        return false;
    }
}

async function saveToOfflineQueue(payload) {
    const storage = await storageGet(['offlineQueue']);
    const queue = storage.offlineQueue || [];
    queue.push({ payload, timestamp: Date.now() });
    await storageSet({ offlineQueue: queue });
    await checkOfflineQueue();
}

async function processOfflineQueue() {
    const storage = await storageGet(['offlineQueue']);
    const queue = storage.offlineQueue || [];
    if (!queue.length) return;
    const processed = [];
    for (const item of queue) {
        try {
            const res = await fetch(`${API_BASE_URL}checkpoints`, {
                method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${currentToken}` },
                body: JSON.stringify(item.payload)
            });
            if (res.ok) processed.push(item);
        } catch (e) {
            console.error('processOfflineQueue error', e);
            break;
        }
    }
    const remaining = queue.filter(i => !processed.includes(i));
    await storageSet({ offlineQueue: remaining });
    await checkOfflineQueue();
}

async function checkOfflineQueue() {
    const storage = await storageGet(['offlineQueue']);
    const queue = storage.offlineQueue || [];
    const queueDiv = document.getElementById('offlineQueue');
    const countSpan = document.getElementById('queueCount');
    if (queue.length > 0) {
        if (countSpan) countSpan.textContent = String(queue.length);
        if (queueDiv) queueDiv.classList.remove('hidden');
    } else {
        if (queueDiv) queueDiv.classList.add('hidden');
    }
}

/* --- UI helpers --- */
function showLoginView() {
    document.getElementById('loginView')?.classList.remove('hidden');
    document.getElementById('mainView')?.classList.add('hidden');
}
function showMainView() {
    document.getElementById('loginView')?.classList.add('hidden');
    document.getElementById('mainView')?.classList.remove('hidden');
}
function showMessage(id, text) {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = text;
    el.classList.remove('hidden');
}
function hideMessage(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.add('hidden');
}
