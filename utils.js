// utils.js — ES Module

// normalisation de titre
export function normalizeTitle(s) {
    if (!s) return '';
    try {
        return s
            .toString()
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^\w\s]/g, '')
            .replace(/\s+/g, ' ')
            .trim();
    } catch (e) {
        return String(s).toLowerCase().trim();
    }
}

// distance de Levenshtein
export function levenshtein(a, b) {
    a = a || '';
    b = b || '';
    if (a === b) return 0;
    const alen = a.length;
    const blen = b.length;
    if (alen === 0) return blen;
    if (blen === 0) return alen;

    const v0 = new Array(blen + 1);
    const v1 = new Array(blen + 1);
    for (let j = 0; j <= blen; j++) v0[j] = j;

    for (let i = 0; i < alen; i++) {
        v1[0] = i + 1;
        for (let j = 0; j < blen; j++) {
            const cost = a[i] === b[j] ? 0 : 1;
            v1[j + 1] = Math.min(v1[j] + 1, v0[j + 1] + 1, v0[j] + cost);
        }
        for (let j = 0; j <= blen; j++) v0[j] = v1[j];
    }
    return v1[blen];
}

// similarité entre deux titres
export function similarityScore(a, b) {
    a = normalizeTitle(a);
    b = normalizeTitle(b);
    if (!a || !b) return 0;
    if (a === b) return 1;

    const at = a.split(' ').filter(Boolean);
    const bt = b.split(' ').filter(Boolean);
    const aset = new Set(at);
    let common = 0;
    for (const t of bt) if (aset.has(t)) common++;
    const tokenScore = common === 0 ? 0 : common / Math.max(at.length, bt.length);

    const dist = levenshtein(a, b);
    const maxLen = Math.max(a.length, b.length);
    const levScore = maxLen === 0 ? 1 : Math.max(0, 1 - dist / maxLen);

    return Math.min(1, 0.6 * levScore + 0.4 * tokenScore);
}

// recherche des meilleurs matchs
export function findBestMatches(query, list, options = {}) {
    const threshold = typeof options.threshold === 'number' ? options.threshold : 0.5;
    const limit = typeof options.limit === 'number' ? options.limit : 10;
    if (!query || !Array.isArray(list) || list.length === 0) return [];

    const q = normalizeTitle(query);
    const scored = list.map(item => {
        const t1 = item.title || item.name || '';
        const t2 = item.original_title || item.alt_title || '';
        const s1 = similarityScore(q, t1);
        const s2 = similarityScore(q, t2);
        const score = Math.max(s1, s2);
        return { ...item, __matchScore: score };
    });

    scored.sort((a, b) => b.__matchScore - a.__matchScore);
    return scored.filter(x => x.__matchScore >= threshold).slice(0, limit);
}
