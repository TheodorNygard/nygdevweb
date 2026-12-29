// DOM elements
const themeToggle = document.getElementById('themeToggle');
const themeIcon = themeToggle.querySelector('use');
const themeColorMeta = document.querySelector('meta[name="theme-color"]');

document.getElementById('year').textContent = new Date().getFullYear();

// data-theme lives on <html> so `color-scheme` reaches the page canvas, which
// themes the scrollbars and native form controls.
function applyTheme(dark) {
    if (dark) {
        document.documentElement.setAttribute('data-theme', 'dark');
    } else {
        document.documentElement.removeAttribute('data-theme');
    }
    themeIcon.setAttribute('href', dark ? '#sun-icon' : '#moon-icon');
    themeToggle.setAttribute('aria-pressed', String(dark));
    themeColorMeta.setAttribute('content', dark ? '#121212' : '#f8f9fa');
}

// Storage throws rather than answering null when the browser blocks site data,
// and an error here would leave the page unthemed. A preference that cannot be
// read is no preference, and one that cannot be kept lasts until the page is
// closed.
function readTheme() {
    try {
        return localStorage.getItem('theme');
    } catch {
        return null;
    }
}

function storeTheme(dark) {
    try {
        localStorage.setItem('theme', dark ? 'dark' : 'light');
    } catch {
        // Blocked or full. The page has already changed colour.
    }
}

function initTheme() {
    const stored = readTheme();

    applyTheme(stored === 'dark'
        || (!stored && window.matchMedia('(prefers-color-scheme: dark)').matches));
}

themeToggle.addEventListener('click', () => {
    const dark = document.documentElement.getAttribute('data-theme') !== 'dark';

    applyTheme(dark);
    storeTheme(dark);
}, {passive: true});

// The script is deferred, so the DOM is ready and the theme lands before first
// paint rather than after every image has loaded.
initTheme();
