const API_BASE = 'http://localhost:4000/api/'; 
const SIMILARITY_THRESHOLD = 0.65;
const DEBOUNCE_MS = 300;

function storageGet(keys) { return new Promise(resolve => chrome.storage.local.get(keys, resolve)); }
function storageSet(obj) { return new Promise(resolve => chrome.storage.local.set(obj, resolve)); }
function storageRemove(keys) { return new Promise(resolve => chrome.storage.local.remove(keys, resolve)); }

let currentToken = null;
let currentUser = null;
let detectedData = null;
let lastCandidates = [];
let selectedManhwaId = null;
let suggestionBox = null;
let _searchTimer = null;


document.addEventListener('DOMContentLoaded', async () => {
    bindUI();
    await checkAuthStatus();
    await checkOfflineQueue();
});

function bindUI() {
    document.getElementById('loginForm')?.addEventListener('submit', handleLogin);
    document.getElementById('logoutBtn')?.addEventListener('click', handleLogout);
    document.getElementById('checkpointBtn')?.addEventListener('click', handleCheckpoint);

    const titleEl = document.getElementById('manhwaTitle');
    if (titleEl) {
        titleEl.addEventListener('input', onTitleInput);
        titleEl.addEventListener('focus', () => { if (lastCandidates.length) renderSuggestions(lastCandidates); });
        titleEl.addEventListener('blur', () => { setTimeout(hideSuggestions, 150); }); 
    }

    ensureSuggestionBox();
}


async function checkAuthStatus() {
    const s = await storageGet(['token', 'user']);
    if (s && s.token && s.user) {
        currentToken = s.token;
        currentUser = s.user;
        showMainView();
        await detectOnActiveTab();
        return;
    }
    showLoginView();
}

async function handleLogin(e) {
    e.preventDefault();
    hideMessage('loginError');
    const identifier = (document.getElementById('identifier') || {}).value?.trim();
    const password = (document.getElementById('password') || {}).value || '';
    if (!identifier || !password) return showMessage('loginError', 'Veuillez remplir tous les champs.');

    const btn = document.getElementById('loginBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Connexion...'; }
    try {
        const res = await fetch(`${API_BASE}auth/login`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier, password })
        });
        if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            throw new Error(err.message || 'Échec connexion');
        }
        const data = await res.json();
        await storageSet({ token: data.token, refreshToken: data.refreshToken, user: data.user });
        currentToken = data.token; currentUser = data.user;
        showMainView();
        await detectOnActiveTab();
    } catch (err) {
        console.error('login', err);
        showMessage('loginError', err.message || 'Erreur connexion');
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Se connecter'; }
    }
}

async function handleLogout() {
    await storageRemove(['token', 'refreshToken', 'user']);
    currentToken = null; currentUser = null;
    selectedManhwaId = null;
    showLoginView();
}


async function detectOnActiveTab() {
    showElement('detectionStatus'); hideElement('manhwaInfo');
    try {
        const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
        const tab = tabs && tabs[0];
        if (!tab || !tab.id) throw new Error('Aucun onglet actif');

        const results = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: () => {
                function extractChapterFromText(text) {
                    if (!text) return '';
                    const patterns = [/chapter\s*(\d+(?:\.\d+)?)/i, /ch\.?\s*(\d+(?:\.\d+)?)/i, /chapitre\s*(\d+(?:\.\d+)?)/i, /ep\.?\s*(\d+(?:\.\d+)?)/i, /#\s*(\d+(?:\.\d+)?)/i, /(?:^|\s)(\d{1,4})(?:$|\s)/];
                    for (const p of patterns) {
                        const m = text.match(p);
                        if (m && m[1]) return m[1];
                    }
                    return '';
                }

                const data = { title: '', chapterRaw: '', chapterNumber: null, url: location.href };
                const og = document.querySelector('meta[property="og:title"]');
                if (og && og.content) data.title = og.content.trim();
                if (!data.title) {
                    const h = document.querySelector('h1, .series-title, .manga-title, .title, .entry-title, .subj, .manhwa-title');
                    if (h && h.textContent) data.title = h.textContent.trim();
                }
                const meta = document.querySelector('meta[name="title"]');
                if (!data.title && meta && meta.content) data.title = meta.content.trim();

                const chapterSelectors = ['.chapter-title', '.chapter-number', '.current-chapter', '[data-chapter]', '._episodeTitle', '.episode-title', '.ep-title'];
                for (const sel of chapterSelectors) {
                    const el = document.querySelector(sel);
                    if (el && el.textContent) {
                        const num = extractChapterFromText(el.textContent);
                        if (num) { data.chapterRaw = el.textContent.trim(); data.chapterNumber = Number(num); break; }
                        if (el.hasAttribute && el.hasAttribute('data-chapter')) {
                            const attr = el.getAttribute('data-chapter');
                            if (attr) { data.chapterRaw = attr; data.chapterNumber = Number(attr); break; }
                        }
                    }
                }

                if (!data.chapterNumber) {
                    const match = location.href.match(/(?:chapter|chapitre|ch|ep)[^\d]*(\d+(?:\.\d+)?)/i);
                    if (match) { data.chapterRaw = match[0]; data.chapterNumber = Number(match[1]); }
                }

                if (!data.chapterNumber && data.title) {
                    const m = data.title.match(/(?:chapter|chapitre|ch|ep)[^\d]*(\d+(?:\.\d+)?)/i);
                    if (m) { data.chapterNumber = Number(m[1]); data.chapterRaw = (m[0] || ''); data.title = data.title.replace(m[0], '').trim(); }
                }

                const slug = (data.title || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
                const chapterSlug = slug ? `${slug}-ch-${data.chapterNumber || '0'}` : null;
                return { title: data.title || '', chapter: { raw: data.chapterRaw || '', number: data.chapterNumber || null, slug: chapterSlug }, currentUrl: data.url };
            }
        });

        if (Array.isArray(results) && results[0] && results[0].result) {
            detectedData = results[0].result;
        } else if (results && results.result) {
            detectedData = results.result;
        } else {
            detectedData = { title: '', chapter: { raw: '', number: null, slug: '' }, currentUrl: tab.url || '' };
        }

        displayDetectedInfo(detectedData);

        if (detectedData && detectedData.title) {
            scheduleSearch(detectedData.title, 0);
        }
    } catch (err) {
        console.error('detectOnActiveTab', err);
        detectedData = { title: '', chapter: { raw: '', number: null, slug: '' }, currentUrl: '' };
        displayDetectedInfo(detectedData);
    } finally {
        hideElement('detectionStatus'); showElement('manhwaInfo');
    }
}

function displayDetectedInfo(data) {
    const titleEl = document.getElementById('manhwaTitle');
    const chapterEl = document.getElementById('chapterNumber');
    const urlEl = document.getElementById('currentUrl');
    const idEl = document.getElementById('manhwaId');

    if (titleEl) titleEl.value = data.title || '';
    if (chapterEl) chapterEl.value = data.chapter && data.chapter.number ? data.chapter.number : (data.chapter && data.chapter.raw ? data.chapter.raw : '');
    if (urlEl) urlEl.value = data.currentUrl || '';
    if (idEl) idEl.setAttribute('data-id', data.manhwaId || '');
}

function ensureSuggestionBox() {
    if (suggestionBox) return;
    suggestionBox = document.createElement('div');
    suggestionBox.id = 'suggestionBox';
    suggestionBox.style.position = 'absolute';
    suggestionBox.style.zIndex = '9999';
    suggestionBox.style.background = '#fff';
    suggestionBox.style.border = '1px solid #ddd';
    suggestionBox.style.maxHeight = '220px';
    suggestionBox.style.overflowY = 'auto';
    suggestionBox.style.boxShadow = '0 4px 8px rgba(0,0,0,0.08)';
    suggestionBox.style.width = 'calc(100% - 24px)';
    suggestionBox.className = 'hidden';

    const parent = document.getElementById('manhwaInfo') || document.body;
    parent.style.position = parent.style.position || 'relative';
    parent.appendChild(suggestionBox);
}

function positionSuggestionBox() {
    const titleEl = document.getElementById('manhwaTitle');
    if (!titleEl || !suggestionBox) return;
    const rect = titleEl.getBoundingClientRect();

    suggestionBox.style.top = (titleEl.offsetTop + titleEl.offsetHeight + 6) + 'px';
    suggestionBox.style.left = (titleEl.offsetLeft) + 'px';
    suggestionBox.style.width = (titleEl.offsetWidth) + 'px';
}

function onTitleInput(e) {
    hideMessage('errorMessage'); hideMessage('successMessage');
    selectedManhwaId = null;
    const q = e.target.value?.trim();
    scheduleSearch(q, DEBOUNCE_MS);
}

function scheduleSearch(query, delay = DEBOUNCE_MS) {
    clearTimeout(_searchTimer);
    _searchTimer = setTimeout(() => { if (query && query.length > 1) fetchSearchCandidates(query); else { lastCandidates = []; hideSuggestions(); } }, delay);
}

async function fetchSearchCandidates(title) {
    try {
        const url = `${API_BASE}manhwa/search?q=${encodeURIComponent(title)}&limit=12`;
        const headers = { 'Content-Type': 'application/json' };
        if (currentToken) headers['Authorization'] = `Bearer ${currentToken}`;
        const res = await fetch(url, { headers });
        if (!res.ok) {

            const fallback = await resolveCandidates(title);
            lastCandidates = fallback;
            return renderSuggestions(fallback);
        }
        const data = await res.json();
        const candidates = data && data.results ? data.results : (data && data.candidates ? data.candidates : []);

        lastCandidates = (candidates || []).map(c => ({
            manhwa_id: c.manhwa_id || c.id || c.manhwaId,
            title: c.title || c.name || '',
            original_title: c.original_title || c.originalTitle || '',
            score: c.score != null ? c.score : 0,
            cover_url: c.cover_url || c.cover || null
        }));
        renderSuggestions(lastCandidates);
    } catch (err) {
        console.error('fetchSearchCandidates', err);
        lastCandidates = [];
        hideSuggestions();
    }
}

async function resolveCandidates(title) {
    try {
        const url = `${API_BASE}manhwa/resolve?q=${encodeURIComponent(title)}&limit=12`;
        const headers = { 'Content-Type': 'application/json' };
        if (currentToken) headers['Authorization'] = `Bearer ${currentToken}`;
        const res = await fetch(url, { headers });
        if (!res.ok) return [];
        const data = await res.json();
        return data.candidates || [];
    } catch (err) {
        console.error('resolveCandidates', err);
        return [];
    }
}

function renderSuggestions(candidates) {
    if (!suggestionBox) ensureSuggestionBox();
    suggestionBox.innerHTML = '';
    if (!candidates || candidates.length === 0) {
        hideSuggestions();
        return;
    }

    positionSuggestionBox();
    suggestionBox.classList.remove('hidden');

    candidates.forEach(c => {
        const row = document.createElement('div');
        row.style.padding = '6px 8px';
        row.style.cursor = 'pointer';
        row.style.borderBottom = '1px solid #f2f2f2';
        row.title = `${c.title}${c.original_title ? ' — ' + c.original_title : ''}`;

        const left = document.createElement('div');
        left.style.display = 'inline-block';
        left.style.verticalAlign = 'middle';
        left.style.width = '40px';
        left.style.height = '56px';
        left.style.marginRight = '8px';
        left.style.background = '#f6f6f6';
        left.style.border = '1px solid #eee';
        left.style.backgroundSize = 'cover';
        left.style.backgroundPosition = 'center';
        if (c.cover_url) left.style.backgroundImage = `url(${c.cover_url})`;

        const info = document.createElement('div');
        info.style.display = 'inline-block';
        info.style.verticalAlign = 'middle';
        info.style.maxWidth = 'calc(100% - 56px)';
        info.innerHTML = `<div style="font-weight:600;font-size:13px;line-height:1.1">${escapeHtml(c.title)}</div>
                          <div style="font-size:12px;color:#666">${escapeHtml(c.original_title || '')}</div>
                          <div style="font-size:11px;color:#888;margin-top:4px">${Math.round((c.score || 0) * 100)}%</div>`;

        row.appendChild(left);
        row.appendChild(info);

        row.addEventListener('click', (ev) => {
            ev.preventDefault();
            selectCandidate(c);
            hideSuggestions();
        });

        suggestionBox.appendChild(row);
    });

    const footer = document.createElement('div');
    footer.style.padding = '8px';
    footer.style.textAlign = 'center';
    footer.style.background = '#fafafa';
    const createBtn = document.createElement('button');
    createBtn.type = 'button';
    createBtn.className = 'btn';
    createBtn.textContent = 'Créer un nouveau manhwa avec ce titre';
    createBtn.addEventListener('click', async (e) => {
        e.preventDefault();
        const titleVal = (document.getElementById('manhwaTitle') || {}).value?.trim();
        if (!titleVal) return showMessage('errorMessage', 'Titre vide');
        if (!confirm(`Créer un nouveau manhwa "${titleVal}" ?`)) return;
        try {
            const created = await createManhwaMinimal(titleVal);
            const newId = created.manhwa_id || created.manhwaId || created.id;
            if (!newId) throw new Error('Création manhwa a renvoyé une réponse inattendue');
            selectCandidate({ manhwa_id: newId, title: titleVal });
            hideSuggestions();
            showMessage('successMessage', 'Manhwa créé et sélectionné');
        } catch (err) {
            console.error('create from suggestions', err);
            showMessage('errorMessage', err.message || 'Erreur création');
        }
    });
    footer.appendChild(createBtn);
    suggestionBox.appendChild(footer);
}

function hideSuggestions() {
    if (suggestionBox) suggestionBox.classList.add('hidden');
}

function selectCandidate(c) {
    if (!c) return;
    selectedManhwaId = Number(c.manhwa_id || c.id);
    document.getElementById('manhwaId')?.setAttribute('data-id', String(selectedManhwaId));
    const titleEl = document.getElementById('manhwaTitle');
    if (titleEl) titleEl.value = c.title || titleEl.value;
    showMessage('successMessage', `Sélectionné: ${c.title}`);
}

async function createManhwaMinimal(title) {
    try {
        const payload = { title, original_title: '', description: '', release_date: null, total_chapters: null, total_seasons: 1, cover_url: null };
        const headers = { 'Content-Type': 'application/json' };
        if (currentToken) headers['Authorization'] = `Bearer ${currentToken}`;
        const res = await fetch(`${API_BASE}manhwa`, {
            method: 'POST',
            headers,
            body: JSON.stringify(payload)
        });
        if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            throw new Error(err.message || 'Erreur création manhwa');
        }
        return await res.json();
    } catch (err) {
        console.error('createManhwaMinimal', err);
        throw err;
    }
}

async function postCheckpoint(payload) {
    const headers = { 'Content-Type': 'application/json' };
    if (currentToken) headers['Authorization'] = `Bearer ${currentToken}`;
    return fetch(`${API_BASE}checkpoints`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload)
    });
}


async function handleCheckpoint(e) {
    e && e.preventDefault();
    hideMessage('errorMessage'); hideMessage('successMessage');

    const title = (document.getElementById('manhwaTitle') || {}).value?.trim();
    const chapterInput = (document.getElementById('chapterNumber') || {}).value?.trim();
    const currentUrl = (document.getElementById('currentUrl') || {}).value?.trim();
    const storedManhwaId = document.getElementById('manhwaId')?.getAttribute('data-id') || selectedManhwaId || null;

    if (!title) return showMessage('errorMessage', 'Veuillez entrer un titre');
    if (!chapterInput) return showMessage('errorMessage', 'Veuillez entrer un chapitre');

    const chapterNumber = parseFloat(chapterInput) || null;
    const chapter = { raw: chapterInput, number: chapterNumber, slug: (chapterInput || '').toLowerCase().replace(/\s+/g, '-') };
    const basePayload = { manhwaTitle: title, chapter, currentUrl };

    if (storedManhwaId) {
        return await sendCheckpointWithSelectedId(basePayload, Number(storedManhwaId));
    }

    const candidates = await fetchSearchCandidatesAndReturn(title);

    if (!candidates || candidates.length === 0) {
        if (!confirm(`Aucun manhwa similaire trouvé pour "${title}". Voulez-vous créer un nouveau manhwa ?`)) {
            return showMessage('errorMessage', 'Action annulée par l\'utilisateur');
        }
        try {
            const created = await createManhwaMinimal(title);
            const newId = created.manhwa_id || created.manhwaId || created.id;
            if (!newId) throw new Error('ID manhwa manquant dans la réponse de création');
            return await sendCheckpointWithSelectedId(basePayload, Number(newId));
        } catch (err) {
            console.error('create then checkpoint failed', err);
            return showMessage('errorMessage', err.message || 'Erreur création manhwa');
        }
    }

    candidates.sort((a, b) => (b.score || 0) - (a.score || 0));
    if (candidates[0].score >= SIMILARITY_THRESHOLD) {
        return await sendCheckpointWithSelectedId(basePayload, Number(candidates[0].manhwa_id || candidates[0].id));
    }

    renderCandidatesUI(candidates.slice(0, 12));
}

async function fetchSearchCandidatesAndReturn(title) {
    try {
        const url = `${API_BASE}manhwa/search?q=${encodeURIComponent(title)}&limit=12`;
        const headers = { 'Content-Type': 'application/json' };
        if (currentToken) headers['Authorization'] = `Bearer ${currentToken}`;
        const res = await fetch(url, { headers });
        if (!res.ok) return await resolveCandidates(title);
        const data = await res.json();
        const candidates = data && data.results ? data.results : (data && data.candidates ? data.candidates : []);
        return (candidates || []).map(c => ({
            manhwa_id: c.manhwa_id || c.id || c.manhwaId,
            title: c.title || c.name || '',
            original_title: c.original_title || c.originalTitle || '',
            score: c.score != null ? c.score : 0,
            cover_url: c.cover_url || c.cover || null
        }));
    } catch (err) {
        console.error('fetchSearchCandidatesAndReturn', err);
        return await resolveCandidates(title);
    }
}

async function sendCheckpointWithSelectedId(basePayload, manhwaId) {
    const payload = { ...basePayload, selectedManhwaId: manhwaId };
    try {
        if (!navigator.onLine) throw new Error('OFFLINE');

        const res = await postCheckpoint(payload);
        if (res.status === 401) {
            const refreshed = await refreshToken();
            if (refreshed) return handleCheckpoint(); 
            throw new Error('Session expirée');
        }
        if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            throw new Error(err.message || 'Erreur serveur checkpoints');
        }
        const data = await res.json();
        if (data && data.action) {
            if (data.action === 'updated' || data.action === 'created_user_manhwa' || data.action === 'created') {
                showMessage('successMessage', '✅ Checkpoint enregistré');
                removeCandidatesUI();
                await processOfflineQueue();
                return;
            } else if (data.action === 'select') {
                renderCandidatesUI(data.candidates || []);
                return;
            } else if (data.action === 'create') {
                if (!confirm('Le serveur ne trouve pas ce manhwa. Voulez-vous le créer maintenant ?')) {
                    return showMessage('errorMessage', 'Création annulée');
                }
                const created = await createManhwaMinimal(basePayload.manhwaTitle);
                const newId = created.manhwa_id || created.manhwaId || created.id;
                if (!newId) throw new Error('Création renvoyée sans ID');
                return await sendCheckpointWithSelectedId(basePayload, Number(newId));
            } else {
                showMessage('errorMessage', 'Réponse serveur inattendue');
            }
        } else {
            showMessage('errorMessage', 'Réponse serveur inattendue');
        }
    } catch (err) {
        if (err && err.message === 'OFFLINE') {
            await saveToOfflineQueue({ ...payload });
            showMessage('successMessage', '📦 Sauvegardé localement (hors-ligne)');
        } else {
            console.error('sendCheckpointWithSelectedId error', err);
            showMessage('errorMessage', err.message || 'Erreur enregistrement');
        }
    }
}

function renderCandidatesUI(candidates) {
    removeCandidatesUI();

    const container = document.createElement('div');
    container.id = 'candidatesContainer';
    container.style.marginTop = '10px';
    container.style.borderTop = '1px solid #eee';
    container.style.paddingTop = '8px';
    container.style.maxHeight = '300px';
    container.style.overflowY = 'auto';

    const title = document.createElement('div');
    title.textContent = 'Résultats possibles (choisissez si correct) :';
    title.style.fontWeight = '600';
    title.style.marginBottom = '6px';
    container.appendChild(title);

    const list = document.createElement('div');
    list.id = 'candidatesList';
    candidates.forEach(c => {
        const row = document.createElement('label');
        row.style.display = 'block';
        row.style.marginBottom = '6px';
        row.style.cursor = 'pointer';
        row.style.padding = '6px';
        row.style.border = '1px solid #f2f2f2';
        row.style.borderRadius = '4px';

        const radio = document.createElement('input');
        radio.type = 'radio';
        radio.name = 'candidate';
        radio.value = c.manhwa_id || c.id;
        radio.style.marginRight = '8px';
        const labelText = document.createTextNode(`${c.title || ''} ${c.original_title ? `(${c.original_title})` : ''} — ${Math.round((c.score || 0) * 100)}%`);
        row.appendChild(radio);
        row.appendChild(labelText);

        list.appendChild(row);
    });
    container.appendChild(list);

    const actions = document.createElement('div');
    actions.style.marginTop = '8px';
    actions.style.display = 'flex';
    actions.style.gap = '8px';

    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.textContent = 'Sélectionner et enregistrer';
    confirmBtn.className = 'btn btn-primary';
    confirmBtn.addEventListener('click', async (ev) => {
        ev.preventDefault();
        const chosen = document.querySelector('input[name="candidate"]:checked');
        if (!chosen) return showMessage('errorMessage', 'Sélectionnez un manhwa');
        const id = Number(chosen.value);
        document.getElementById('manhwaId')?.setAttribute('data-id', String(id));
        const titleVal = (document.getElementById('manhwaTitle') || {}).value?.trim();
        const chapterInput = (document.getElementById('chapterNumber') || {}).value?.trim();
        const chapterNumber = parseFloat(chapterInput) || null;
        const chapter = { raw: chapterInput, number: chapterNumber, slug: (chapterInput || '').toLowerCase().replace(/\s+/g, '-') };
        await sendCheckpointWithSelectedId({ manhwaTitle: titleVal, chapter, currentUrl: (document.getElementById('currentUrl') || {}).value || '' }, id);
    });

    const createBtn = document.createElement('button');
    createBtn.type = 'button';
    createBtn.textContent = 'Créer nouveau manhwa';
    createBtn.className = 'btn';
    createBtn.addEventListener('click', async (ev) => {
        ev.preventDefault();
        const titleVal = (document.getElementById('manhwaTitle') || {}).value?.trim();
        if (!titleVal) return showMessage('errorMessage', 'Titre vide');
        if (!confirm(`Créer un nouveau manhwa "${titleVal}" ?`)) return;
        try {
            const created = await createManhwaMinimal(titleVal);
            const newId = created.manhwa_id || created.manhwaId || created.id;
            if (!newId) throw new Error('Création manhwa a renvoyé une réponse inattendue');
            document.getElementById('manhwaId')?.setAttribute('data-id', String(newId));
            const chapterInput = (document.getElementById('chapterNumber') || {}).value?.trim();
            const chapterNumber = parseFloat(chapterInput) || null;
            await sendCheckpointWithSelectedId({ manhwaTitle: titleVal, chapter: { raw: chapterInput, number: chapterNumber, slug: (chapterInput || '').toLowerCase().replace(/\s+/g, '-') }, currentUrl: (document.getElementById('currentUrl') || {}).value || '' }, Number(newId));
        } catch (err) {
            console.error('create from ui', err);
            showMessage('errorMessage', err.message || 'Erreur création');
        }
    });

    actions.appendChild(confirmBtn);
    actions.appendChild(createBtn);
    container.appendChild(actions);

    const parent = document.getElementById('manhwaInfo') || document.body;
    parent.appendChild(container);
}

function removeCandidatesUI() {
    const existing = document.getElementById('candidatesContainer');
    if (existing) existing.remove();
}

async function saveToOfflineQueue(payload) {
    const s = await storageGet(['offlineQueue']);
    const queue = (s && s.offlineQueue) ? s.offlineQueue : [];
    queue.push({ payload, timestamp: Date.now() });
    await storageSet({ offlineQueue: queue });
    await checkOfflineQueue();
}

async function processOfflineQueue() {
    const s = await storageGet(['offlineQueue', 'token']);
    const queue = (s && s.offlineQueue) ? s.offlineQueue : [];
    const token = s && s.token;
    if (!queue.length || !token) return;

    const remaining = [];
    for (const item of queue) {
        try {
            const res = await fetch(`${API_BASE}checkpoints`, {
                method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` }, body: JSON.stringify(item.payload)
            });
            if (!res.ok) remaining.push(item);
        } catch (err) {
            remaining.push(item);
        }
    }
    await storageSet({ offlineQueue: remaining });
    await checkOfflineQueue();
}

async function checkOfflineQueue() {
    const s = await storageGet(['offlineQueue']);
    const queue = (s && s.offlineQueue) ? s.offlineQueue : [];
    const div = document.getElementById('offlineQueue');
    const span = document.getElementById('queueCount');
    if (queue.length > 0) {
        if (span) span.textContent = String(queue.length);
        if (div) div.classList.remove('hidden');
    } else {
        if (div) div.classList.add('hidden');
    }
}


async function refreshToken() {
    try {
        const s = await storageGet(['refreshToken']);
        if (!s || !s.refreshToken) return false;
        const res = await fetch(`${API_BASE}auth/refresh`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken: s.refreshToken }) });
        if (!res.ok) return false;
        const data = await res.json();
        await storageSet({ token: data.token, refreshToken: data.refreshToken || s.refreshToken });
        currentToken = data.token;
        return true;
    } catch (err) {
        console.error('refreshToken', err);
        return false;
    }
}

function showLoginView() { document.getElementById('loginView')?.classList.remove('hidden'); document.getElementById('mainView')?.classList.add('hidden'); }
function showMainView() { document.getElementById('loginView')?.classList.add('hidden'); document.getElementById('mainView')?.classList.remove('hidden'); }
function showElement(id) { document.getElementById(id)?.classList.remove('hidden'); }
function hideElement(id) { document.getElementById(id)?.classList.add('hidden'); }
function showMessage(id, text) { const el = document.getElementById(id); if (!el) return; el.textContent = text; el.classList.remove('hidden'); }
function hideMessage(id) { const el = document.getElementById(id); if (!el) return; el.classList.add('hidden'); }


function escapeHtml(str) {
    if (!str) return '';
    return str.replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[m]);
}
