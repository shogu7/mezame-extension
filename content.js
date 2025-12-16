// contentScript.js - page detection
(function () {
    function detectManhwaInfo() {
        const result = { title: '', chapter: '', url: location.href, confidence: 'low' };
        const og = document.querySelector('meta[property="og:title"]');
        if (og && og.content) { result.title = og.content.trim(); result.confidence = 'medium'; }
        if (!result.title) {
            const h = document.querySelector('h1, .series-title, .manga-title, .title, .entry-title');
            if (h && h.textContent) { result.title = h.textContent.trim(); result.confidence = 'medium'; }
        }
        const match = location.href.match(/(?:chapter|chapitre|ch|ep)[^\d]*(\d+(?:\.\d+)?)/i);
        if (match) { result.chapter = match[1]; result.confidence = result.confidence === 'medium' ? 'high' : 'medium'; }
        return result;
    }

    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
        if (msg && msg.action === 'detectManhwa') {
            sendResponse(detectManhwaInfo());
        }
    });

    // optional: notify background when SPA url changes
    let lastUrl = location.href;
    setInterval(() => {
        if (location.href !== lastUrl) {
            lastUrl = location.href;
            const d = detectManhwaInfo();
            chrome.runtime.sendMessage({ action: 'pageChanged', data: d });
        }
    }, 2000);
})();
