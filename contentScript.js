// Content Script - Injecté dans toutes les pages
// Ce script détecte automatiquement les informations de manhwa/manga

(function () {
    'use strict';

    // Charger la configuration personnalisée si disponible
    let customConfig = null;

    // Initialisation
    chrome.storage.local.get(['siteConfig'], (result) => {
        if (result.siteConfig) {
            customConfig = result.siteConfig;
        }
    });

    // Fonction principale de détection
    function detectManhwaInfo() {
        const hostname = window.location.hostname;
        const result = {
            title: '',
            chapter: '',
            url: window.location.href,
            confidence: 'low',
            manhwaId: null,
            detectionMethod: []
        };

        // 1. Essayer la configuration personnalisée par site
        if (customConfig && customConfig[hostname]) {
            const siteConfig = customConfig[hostname];

            if (siteConfig.titleSelector) {
                const titleEl = document.querySelector(siteConfig.titleSelector);
                if (titleEl) {
                    result.title = titleEl.textContent.trim();
                    result.confidence = 'high';
                    result.detectionMethod.push('custom-selector');
                }
            }

            if (siteConfig.chapterSelector) {
                const chapterEl = document.querySelector(siteConfig.chapterSelector);
                if (chapterEl) {
                    result.chapter = extractChapterNumber(chapterEl.textContent);
                    result.detectionMethod.push('custom-selector');
                }
            }
        }

        // 2. Détection par meta tags Open Graph
        if (!result.title) {
            const ogTitle = document.querySelector('meta[property="og:title"]');
            if (ogTitle && ogTitle.content) {
                result.title = ogTitle.content.trim();
                result.confidence = 'medium';
                result.detectionMethod.push('og-title');
            }
        }

        // 3. Détection par meta tags standard
        if (!result.title) {
            const metaTitle = document.querySelector('meta[name="title"]');
            if (metaTitle && metaTitle.content) {
                result.title = metaTitle.content.trim();
                result.confidence = 'medium';
                result.detectionMethod.push('meta-title');
            }
        }

        // 4. Détection par JSON-LD (Schema.org)
        if (!result.title) {
            const jsonLd = extractFromJsonLd();
            if (jsonLd.title) {
                result.title = jsonLd.title;
                result.confidence = 'high';
                result.detectionMethod.push('json-ld');
            }
            if (jsonLd.chapter && !result.chapter) {
                result.chapter = jsonLd.chapter;
            }
        }

        // 5. Détection par sélecteurs CSS courants
        if (!result.title) {
            const cssResult = detectByCommonSelectors();
            if (cssResult.title) {
                result.title = cssResult.title;
                result.confidence = cssResult.confidence;
                result.detectionMethod.push('css-selectors');
            }
            if (cssResult.chapter && !result.chapter) {
                result.chapter = cssResult.chapter;
            }
        }

        // 6. Détection par h1/h2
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

        // 7. Fallback sur document.title
        if (!result.title) {
            result.title = document.title;
            result.confidence = 'very-low';
            result.detectionMethod.push('document-title');
        }

        // 8. Détection du chapitre dans l'URL
        if (!result.chapter) {
            const urlChapter = extractChapterFromUrl(window.location.href);
            if (urlChapter) {
                result.chapter = urlChapter;
                result.confidence = result.confidence === 'low' ? 'medium' : result.confidence;
                result.detectionMethod.push('url-pattern');
            }
        }

        // 9. Détection du chapitre dans le titre
        if (!result.chapter) {
            const chapterFromTitle = extractChapterFromText(result.title);
            if (chapterFromTitle) {
                result.chapter = chapterFromTitle;
                // Nettoyer le titre
                result.title = cleanTitle(result.title);
                result.detectionMethod.push('title-pattern');
            }
        }

        // 10. Recherche de breadcrumb
        const breadcrumb = detectFromBreadcrumb();
        if (breadcrumb.title && !result.title) {
            result.title = breadcrumb.title;
        }
        if (breadcrumb.chapter && !result.chapter) {
            result.chapter = breadcrumb.chapter;
            result.detectionMethod.push('breadcrumb');
        }

        return result;
    }

    // Extraire depuis JSON-LD
    function extractFromJsonLd() {
        const result = { title: '', chapter: '' };

        try {
            const scripts = document.querySelectorAll('script[type="application/ld+json"]');

            for (const script of scripts) {
                const data = JSON.parse(script.textContent);

                // Gérer différents types de schema
                if (data['@type'] === 'ComicIssue' || data['@type'] === 'Book' || data['@type'] === 'Article') {
                    if (data.name) {
                        result.title = data.name;
                    }
                    if (data.issueNumber) {
                        result.chapter = String(data.issueNumber);
                    }
                }

                // Vérifier dans isPartOf pour les séries
                if (data.isPartOf && data.isPartOf.name) {
                    result.title = data.isPartOf.name;
                }

                if (result.title) break;
            }
        } catch (e) {
            // Ignorer les erreurs de parsing JSON
        }

        return result;
    }

    // Détection par sélecteurs CSS courants
    function detectByCommonSelectors() {
        const result = { title: '', chapter: '', confidence: 'medium' };

        const titleSelectors = [
            '.series-title',
            '.manga-title',
            '.manhwa-title',
            '.comic-title',
            '.webtoon-title',
            '[class*="series-name"]',
            '[class*="manga-name"]',
            '[class*="manhwa-name"]',
            '[class*="comic-name"]',
            '[data-selector="series-title"]',
            '.entry-title'
        ];

        const chapterSelectors = [
            '.chapter-title',
            '.chapter-number',
            '.current-chapter',
            '[class*="chapter"]',
            '[data-chapter]'
        ];

        // Chercher le titre
        for (const selector of titleSelectors) {
            const element = document.querySelector(selector);
            if (element && element.textContent.trim()) {
                result.title = element.textContent.trim();
                result.confidence = 'high';
                break;
            }
        }

        // Chercher le chapitre
        for (const selector of chapterSelectors) {
            const element = document.querySelector(selector);
            if (element) {
                if (element.hasAttribute('data-chapter')) {
                    result.chapter = element.getAttribute('data-chapter');
                } else {
                    result.chapter = extractChapterNumber(element.textContent);
                }
                if (result.chapter) break;
            }
        }

        return result;
    }

    // Extraire le chapitre depuis l'URL
    function extractChapterFromUrl(url) {
        const patterns = [
            /chapter[-_]?(\d+(?:\.\d+)?)/i,
            /ch[-_]?(\d+(?:\.\d+)?)/i,
            /chapitre[-_]?(\d+(?:\.\d+)?)/i,
            /c[-_](\d+(?:\.\d+)?)/i,
            /ep[-_]?(\d+(?:\.\d+)?)/i,
            /episode[-_]?(\d+(?:\.\d+)?)/i,
            /\/(\d+)(?:\/|$)/
        ];

        for (const pattern of patterns) {
            const match = url.match(pattern);
            if (match && match[1]) {
                return match[1];
            }
        }

        return null;
    }

    // Extraire le chapitre depuis un texte
    function extractChapterFromText(text) {
        const patterns = [
            /chapter\s*(\d+(?:\.\d+)?)/i,
            /ch\.?\s*(\d+(?:\.\d+)?)/i,
            /chapitre\s*(\d+(?:\.\d+)?)/i,
            /#(\d+(?:\.\d+)?)/,
            /ep\.?\s*(\d+(?:\.\d+)?)/i
        ];

        for (const pattern of patterns) {
            const match = text.match(pattern);
            if (match && match[1]) {
                return match[1];
            }
        }

        return null;
    }

    // Extraire juste le numéro de chapitre
    function extractChapterNumber(text) {
        const chapter = extractChapterFromText(text);
        if (chapter) return chapter;

        // Essayer d'extraire juste un nombre
        const numberMatch = text.match(/\d+(?:\.\d+)?/);
        if (numberMatch) {
            return numberMatch[0];
        }

        return '';
    }

    // Nettoyer le titre (enlever les mentions de chapitre)
    function cleanTitle(title) {
        let cleaned = title;

        // Enlever les patterns de chapitre
        cleaned = cleaned.replace(/chapter\s*\d+(?:\.\d+)?/gi, '');
        cleaned = cleaned.replace(/ch\.?\s*\d+(?:\.\d+)?/gi, '');
        cleaned = cleaned.replace(/chapitre\s*\d+(?:\.\d+)?/gi, '');
        cleaned = cleaned.replace(/ep\.?\s*\d+(?:\.\d+)?/gi, '');

        // Enlever les tirets/traits en fin
        cleaned = cleaned.replace(/[-–—:]+\s*$/, '');
        cleaned = cleaned.replace(/^\s*[-–—:]+/, '');

        // Enlever les espaces multiples
        cleaned = cleaned.replace(/\s+/g, ' ');

        return cleaned.trim();
    }

    // Détecter depuis le breadcrumb
    function detectFromBreadcrumb() {
        const result = { title: '', chapter: '' };

        const breadcrumbSelectors = [
            '.breadcrumb',
            '.breadcrumbs',
            '[class*="breadcrumb"]',
            'nav[aria-label="breadcrumb"]',
            '[role="navigation"] ol',
            '[itemtype*="BreadcrumbList"]'
        ];

        for (const selector of breadcrumbSelectors) {
            const breadcrumb = document.querySelector(selector);
            if (breadcrumb) {
                const items = breadcrumb.querySelectorAll('li, a, span');

                if (items.length >= 2) {
                    // Le titre est souvent l'avant-dernier élément
                    const titleItem = items[items.length - 2];
                    if (titleItem) {
                        result.title = titleItem.textContent.trim();
                    }

                    // Le chapitre est souvent le dernier élément
                    const chapterItem = items[items.length - 1];
                    if (chapterItem) {
                        result.chapter = extractChapterNumber(chapterItem.textContent);
                    }
                }

                if (result.title) break;
            }
        }

        return result;
    }

    // Écouter les messages du popup
    chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
        if (request.action === 'detectManhwa') {
            const detected = detectManhwaInfo();
            sendResponse(detected);
        }
    });

    // Envoyer automatiquement les infos détectées si la page change
    let lastUrl = window.location.href;

    function checkForUrlChange() {
        if (window.location.href !== lastUrl) {
            lastUrl = window.location.href;

            // Attendre que la page soit chargée
            setTimeout(() => {
                const detected = detectManhwaInfo();
                chrome.runtime.sendMessage({
                    action: 'pageChanged',
                    data: detected
                });
            }, 1000);
        }
    }

    // Observer les changements d'URL (pour les SPA)
    setInterval(checkForUrlChange, 2000);

    // Observer les changements DOM pour les sites dynamiques
    const observer = new MutationObserver((mutations) => {
        // Réagir uniquement aux changements significatifs
        const significantChange = mutations.some(mutation =>
            mutation.addedNodes.length > 0 ||
            mutation.removedNodes.length > 0
        );

        if (significantChange) {
            checkForUrlChange();
        }
    });

    observer.observe(document.body, {
        childList: true,
        subtree: true
    });

})();