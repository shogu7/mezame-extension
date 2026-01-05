
(function () {
    'use strict';


    let customConfig = null;
    chrome.storage && chrome.storage.local && chrome.storage.local.get(['siteConfig'], (res) => {
        if (res && res.siteConfig) customConfig = res.siteConfig;
    });

    function cleanTitle(title) {
        if (!title) return '';
        let cleaned = title;
        cleaned = cleaned.replace(/(?:chapter|chapitre|ch|ep|episode)[\s.:_-]*\d+(?:\.\d+)?/ig, '');
        cleaned = cleaned.replace(/[\u200B-\u200D\uFEFF]/g, '');
        cleaned = cleaned.replace(/[\/_]+/g, ' ');
        cleaned = cleaned.replace(/[^\p{L}\p{N}\s'\-]+/gu, ' ');
        cleaned = cleaned.replace(/\s{2,}/g, ' ').trim();
        return cleaned;
    }

    function extractChapterFromText(text) {
        if (!text) return null;
        const patterns = [
            /chapter\s*(\d+(?:\.\d+)?)/i,
            /ch\.?\s*(\d+(?:\.\d+)?)/i,
            /chapitre\s*(\d+(?:\.\d+)?)/i,
            /ep\.?\s*(\d+(?:\.\d+)?)/i,
            /#\s*(\d+(?:\.\d+)?)/i,
            /(?:^|\s)(\d{1,4})(?:$|\s)/
        ];
        for (const p of patterns) {
            const m = text.match(p);
            if (m && m[1]) return m[1];
        }
        return null;
    }

    function extractFromJsonLd() {
        const result = { title: '', chapter: '' };
        const scripts = document.querySelectorAll('script[type="application/ld+json"]');
        for (const script of scripts) {
            try {
                const data = JSON.parse(script.textContent);
                if (!data) continue;
                if (Array.isArray(data)) {
                    for (const d of data) {
                        if (d.name) result.title = result.title || d.name;
                        if (d.issueNumber) result.chapter = result.chapter || String(d.issueNumber);
                        if (d.isPartOf && d.isPartOf.name) result.title = result.title || d.isPartOf.name;
                    }
                } else {
                    if (data.name) result.title = result.title || data.name;
                    if (data.issueNumber) result.chapter = result.chapter || String(data.issueNumber);
                    if (data.isPartOf && data.isPartOf.name) result.title = result.title || data.isPartOf.name;
                }
            } catch (e) {
            }
            if (result.title) break;
        }
        return result;
    }

    function detectByCommonSelectors() {
        const result = { title: '', chapter: '' };
        const titleSelectors = [
            '.series-title', '.manga-title', '.manhwa-title', '.comic-title', '.webtoon-title',
            '[class*="series-name"]', '[class*="manga-name"]', '[class*="manhwa-name"]', '[class*="comic-name"]',
            '[data-selector="series-title"]', '.entry-title', '.subj', '.series-name'
        ];
        const chapterSelectors = [
            '.chapter-title', '.chapter-number', '.current-chapter', '[class*="chapter"]', '[data-chapter]', '._episodeTitle', '.episode-title'
        ];

        for (const s of titleSelectors) {
            const el = document.querySelector(s);
            if (el && el.textContent && el.textContent.trim()) {
                result.title = el.textContent.trim();
                break;
            }
        }

        for (const s of chapterSelectors) {
            const el = document.querySelector(s);
            if (!el) continue;
            if (el.hasAttribute && el.hasAttribute('data-chapter')) {
                result.chapter = el.getAttribute('data-chapter');
            } else if (el.textContent) {
                const c = extractChapterFromText(el.textContent);
                if (c) result.chapter = c;
            }
            if (result.chapter) break;
        }

        return result;
    }

    function extractChapterFromUrl(url) {
        if (!url) return null;
        const patterns = [
            /(?:chapter|chapitre|ch|ep)[^\d]*(\d+(?:\.\d+)?)/i,
            /\/c\/(\d+(?:\.\d+)?)(?:\/|$)/i,
            /\/episode[-_]?(\d+(?:\.\d+)?)/i,
            /\/chapitre[-_]?(\d+(?:\.\d+)?)/i,
            /\/(\d+)(?:\/|$)/
        ];
        for (const p of patterns) {
            const m = url.match(p);
            if (m && m[1]) return m[1];
        }
        return null;
    }

    function detectFromBreadcrumb() {
        const result = { title: '', chapter: '' };
        const selectors = ['.breadcrumb', '.breadcrumbs', '[class*="breadcrumb"]', 'nav[aria-label="breadcrumb"]', '[itemtype*="BreadcrumbList"]'];
        for (const sel of selectors) {
            const b = document.querySelector(sel);
            if (!b) continue;
            const items = b.querySelectorAll('li, a, span');
            if (!items || items.length < 1) continue;
            for (let i = 0; i < items.length; i++) {
                const text = items[i].textContent.trim();
                if (!result.title && text && !/\bhome\b/i.test(text)) {
                    result.title = result.title || text;
                }
                const chap = extractChapterFromText(text);
                if (chap) result.chapter = chap;
            }
            if (result.title) break;
        }
        return result;
    }

    function detectManhwaInfo() {
        const hostname = window.location.hostname;
        const result = { title: '', chapter: '', url: window.location.href, confidence: 'low', manhwaId: null, detectionMethod: [] };

        if (customConfig && customConfig[hostname]) {
            const cfg = customConfig[hostname];
            if (cfg.titleSelector) {
                const el = document.querySelector(cfg.titleSelector);
                if (el && el.textContent) {
                    result.title = el.textContent.trim();
                    result.confidence = 'high';
                    result.detectionMethod.push('custom-selector');
                }
            }
            if (cfg.chapterSelector) {
                const el = document.querySelector(cfg.chapterSelector);
                if (el) {
                    const chap = el.getAttribute && el.getAttribute('data-chapter') ? el.getAttribute('data-chapter') : extractChapterFromText(el.textContent || '');
                    if (chap) {
                        result.chapter = chap;
                        result.detectionMethod.push('custom-selector');
                    }
                }
            }
        }

        if (!result.title) {
            const og = document.querySelector('meta[property="og:title"]');
            if (og && og.content) {
                result.title = og.content.trim();
                result.confidence = 'medium';
                result.detectionMethod.push('og-title');
            }
        }

        if (!result.title) {
            const meta = document.querySelector('meta[name="title"]');
            if (meta && meta.content) {
                result.title = meta.content.trim();
                result.confidence = 'medium';
                result.detectionMethod.push('meta-title');
            }
        }

        if (!result.title) {
            const json = extractFromJsonLd();
            if (json.title) {
                result.title = json.title;
                result.detectionMethod.push('json-ld');
                result.confidence = 'high';
            }
            if (json.chapter && !result.chapter) result.chapter = json.chapter;
        }

        if (!result.title) {
            const css = detectByCommonSelectors();
            if (css.title) {
                result.title = css.title;
                result.confidence = css.chapter ? 'high' : 'medium';
                result.detectionMethod.push('css-selectors');
            }
            if (css.chapter && !result.chapter) result.chapter = css.chapter;
        }

        if (!result.title) {
            const h1 = document.querySelector('h1');
            if (h1 && h1.textContent.trim()) {
                result.title = h1.textContent.trim();
                result.confidence = 'medium';
                result.detectionMethod.push('h1');
            } else {
                const h2 = document.querySelector('h2');
                if (h2 && h2.textContent.trim()) {
                    result.title = h2.textContent.trim();
                    result.confidence = 'low';
                    result.detectionMethod.push('h2');
                }
            }
        }

        if (!result.title) {
            result.title = document.title || '';
            result.confidence = 'very-low';
            result.detectionMethod.push('document-title');
        }

        if (!result.chapter) {
            const urlChap = extractChapterFromUrl(window.location.href);
            if (urlChap) {
                result.chapter = urlChap;
                result.confidence = result.confidence === 'low' ? 'medium' : result.confidence;
                result.detectionMethod.push('url-pattern');
            }
        }

        if (!result.chapter) {
            const fromTitle = extractChapterFromText(result.title);
            if (fromTitle) {
                result.chapter = fromTitle;
                result.title = cleanTitle(result.title);
                result.detectionMethod.push('title-pattern');
            }
        }

        if (!result.chapter) {
            const bc = detectFromBreadcrumb();
            if (bc.chapter) {
                result.chapter = bc.chapter;
                result.detectionMethod.push('breadcrumb');
            }
            if (bc.title && !result.title) result.title = bc.title;
        }

        result.title = cleanTitle(result.title);
        return result;
    }

    chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
        if (request && request.action === 'detectManhwa') {
            const detected = detectManhwaInfo();
            sendResponse(detected);
        }
    });

    (function observeUrlChanges() {
        let lastUrl = location.href;
        const notify = () => {
            const detected = detectManhwaInfo();
            try { chrome.runtime.sendMessage({ action: 'pageChanged', data: detected }); } catch (e) { /* ignore */ }
        };

        const _push = history.pushState;
        history.pushState = function () {
            _push.apply(this, arguments);
            setTimeout(notify, 300);
            return;
        };
        const _replace = history.replaceState;
        history.replaceState = function () {
            _replace.apply(this, arguments);
            setTimeout(notify, 300);
            return;
        };


        setInterval(() => {
            if (location.href !== lastUrl) {
                lastUrl = location.href;
                setTimeout(notify, 500);
            }
        }, 1500);

        const observer = new MutationObserver((mutations) => {
            if (mutations.some(m => m.addedNodes.length > 0 || m.removedNodes.length > 0)) {
                setTimeout(() => {
                    if (location.href !== lastUrl) lastUrl = location.href;
                    notify();
                }, 400);
            }
        });
        if (document.body) observer.observe(document.body, { childList: true, subtree: true });
    })();

})();
