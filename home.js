/**
 * home.js
 * CareSync Landing Page — Interactions, Animations, Counter & Contact Form
 */

// ── Navbar Scroll Effect ──────────────────────────────────────────────────
function initNavbarScroll() {
    const nav = document.getElementById('home-nav');
    if (!nav) return;
    const onScroll = () => {
        nav.classList.toggle('scrolled', window.scrollY > 40);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
}

// ── Mobile Hamburger ──────────────────────────────────────────────────────
function initMobileNav() {
    const hamburger = document.getElementById('nav-hamburger');
    const drawer    = document.getElementById('mobile-nav-drawer');
    if (!hamburger || !drawer) return;

    hamburger.addEventListener('click', () => {
        drawer.classList.toggle('open');
    });
    // Close drawer on link click
    drawer.querySelectorAll('a').forEach(a => {
        a.addEventListener('click', () => drawer.classList.remove('open'));
    });
    // Close on outside click
    document.addEventListener('click', (e) => {
        if (!hamburger.contains(e.target) && !drawer.contains(e.target)) {
            drawer.classList.remove('open');
        }
    });
}

// ── Scroll-reveal (IntersectionObserver) ─────────────────────────────────
function initScrollReveal() {
    const els = document.querySelectorAll('#home-page .fade-up');
    if (!els.length) return;

    const observer = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                entry.target.classList.add('visible');
                observer.unobserve(entry.target);
            }
        });
    }, { threshold: 0.12 });

    els.forEach(el => observer.observe(el));
}

// ── Animated Counters ────────────────────────────────────────────────────
function animateCounter(el, target, suffix = '', duration = 2000) {
    const start = performance.now();
    const update = (now) => {
        const elapsed = now - start;
        const progress = Math.min(elapsed / duration, 1);
        // Ease-out cubic
        const ease = 1 - Math.pow(1 - progress, 3);
        const current = Math.floor(ease * target);
        el.textContent = current.toLocaleString() + suffix;
        if (progress < 1) requestAnimationFrame(update);
        else el.textContent = target.toLocaleString() + suffix;
    };
    requestAnimationFrame(update);
}

function initCounters() {
    const counters = document.querySelectorAll('[data-counter]');
    if (!counters.length) return;

    const observer = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
            if (entry.isIntersecting && !entry.target.dataset.done) {
                entry.target.dataset.done = '1';
                const target = parseInt(entry.target.dataset.counter, 10);
                const suffix = entry.target.dataset.suffix || '';
                animateCounter(entry.target, target, suffix, 2200);
                observer.unobserve(entry.target);
            }
        });
    }, { threshold: 0.3 });

    counters.forEach(el => observer.observe(el));
}

// ── Hero Progress Bars ────────────────────────────────────────────────────
function initProgressBars() {
    const bars = document.querySelectorAll('.hero-progress-fill');
    bars.forEach(bar => {
        const w = bar.dataset.width || '70';
        setTimeout(() => { bar.style.width = w + '%'; }, 600);
    });
}

// ── Contact Form ──────────────────────────────────────────────────────────
function initContactForm() {
    const form = document.getElementById('contact-form');
    if (!form) return;

    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = form.querySelector('.btn-contact-submit');
        const originalText = btn.innerHTML;
        btn.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" class="spin-icon"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg> Sending…`;
        btn.disabled = true;

        // Simulate send (replace with real API if needed)
        await new Promise(r => setTimeout(r, 1500));

        btn.innerHTML = `✅ Message Sent!`;
        btn.style.background = 'hsl(142,71%,45%)';

        // Show success toast if available
        if (typeof showToast === 'function') {
            showToast('Message Sent', 'We\'ll get back to you within 24 hours!', 'success');
        }

        setTimeout(() => {
            form.reset();
            btn.innerHTML = originalText;
            btn.style.background = '';
            btn.disabled = false;
        }, 3000);
    });
}

// ── Smooth Scroll for nav links ───────────────────────────────────────────
function initSmoothScroll() {
    document.querySelectorAll('a[href^="#"]').forEach(link => {
        link.addEventListener('click', (e) => {
            const id = link.getAttribute('href').slice(1);
            const target = document.getElementById(id);
            if (target) {
                e.preventDefault();
                target.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
        });
    });
}

// ── Home Theme Toggle ─────────────────────────────────────────────────────
function initHomeTheme() {
    const btn = document.getElementById('home-theme-btn');
    if (!btn) return;
    // sync icon on load
    updateHomeThemeIcon();
    btn.addEventListener('click', () => {
        const current = document.documentElement.getAttribute('data-theme');
        const next = current === 'dark' ? 'light' : 'dark';
        document.documentElement.setAttribute('data-theme', next);
        localStorage.setItem('hms_theme', next);
        updateHomeThemeIcon();
    });
}

function updateHomeThemeIcon() {
    const btn = document.getElementById('home-theme-btn');
    if (!btn) return;
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    btn.innerHTML = isDark
        ? `<svg width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>`
        : `<svg width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`;
}

// ── "Learn More" smooth scroll to features ───────────────────────────────
window.scrollToFeatures = function () {
    document.getElementById('features')?.scrollIntoView({ behavior: 'smooth' });
};

// ── Navigate to login from home page ─────────────────────────────────────
window.goToLogin = function () {
    showHomePage(false);   // defined in app.js
};

// ── CSS spin animation for submit button ─────────────────────────────────
(function addSpinStyle() {
    if (document.getElementById('spin-style')) return;
    const s = document.createElement('style');
    s.id = 'spin-style';
    s.textContent = `@keyframes spin { to { transform: rotate(360deg); } } .spin-icon { animation: spin 0.8s linear infinite; }`;
    document.head.appendChild(s);
})();

// ── Master Init ───────────────────────────────────────────────────────────
export function initHomePage() {
    initNavbarScroll();
    initMobileNav();
    initScrollReveal();
    initCounters();
    initProgressBars();
    initContactForm();
    initSmoothScroll();
    initHomeTheme();
}
