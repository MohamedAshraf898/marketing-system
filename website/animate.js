// Motion layer (GSAP + ScrollTrigger). Runs only when motion is allowed and GSAP loaded; otherwise the
// page stays fully usable and app.js's simple fade-in takes over.
(() => {
  const html = document.documentElement;
  const loader = document.getElementById('loader');
  if (!window.gsap || !window.ScrollTrigger || !html.classList.contains('anim')) {
    html.classList.remove('anim', 'loading');
    loader?.remove();
    return;
  }
  loader.style.animation = 'none';
  // the intro plays from the top (unless a section link was opened)
  if (!location.hash) { try { history.scrollRestoration = 'manual'; } catch { /* old browsers */ } scrollTo(0, 0); }
  gsap.registerPlugin(ScrollTrigger);

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const rtl = () => html.dir === 'rtl';
  const dir = () => (rtl() ? -1 : 1);
  const fine = matchMedia('(hover: hover) and (pointer: fine)').matches;
  if (fine) html.classList.add('fine');
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  // ── word splitting (whole words only, so Arabic letters stay joined) ──
  function split(el) {
    const words = el.textContent.trim().split(/\s+/);
    el.innerHTML = words.map((w) => `<span class="w"><span class="wi">${esc(w)}</span></span>`).join(' ');
    return $$('.wi', el);
  }
  const heroParts = $$('.hero-title [data-i18n]');
  const heads = $$('h2[data-i18n]');
  heroParts.forEach(split);
  heads.forEach(split);
  const heroWords = () => heroParts.flatMap((p) => $$('.wi', p));

  // ── scramble numbers ("01" → random digits → "01") ──
  function scramble(el, final, duration = 0.9) {
    const o = { p: 0 };
    return gsap.to(o, {
      p: 1, duration, ease: 'none',
      onUpdate: () => { el.textContent = o.p >= 1 ? final : final.replace(/\d/g, () => Math.floor(Math.random() * 10)); },
    });
  }

  // ── extra decor built in JS (no HTML noise) ──
  $$('.card').forEach((c) => {
    const big = document.createElement('span');
    big.className = 'card-big';
    big.setAttribute('aria-hidden', 'true');
    big.textContent = $('.card-num', c).textContent;
    c.prepend(big);
  });

  // ══════════════ LOADER → INTRO ══════════════
  const intro = gsap.timeline({ paused: true, defaults: { ease: 'expo.out' } });
  intro
    .from('.nav .nav-row > *', { y: -110, autoAlpha: 0, duration: 1.1, stagger: 0.1 })
    .from('.eyebrow', { y: 30, autoAlpha: 0, scale: 0.9, duration: 0.9 }, '<.1')
    .fromTo(heroWords(), { yPercent: 120, rotate: 7 }, { yPercent: 0, rotate: 0, duration: 1.3, stagger: 0.09 }, '<.1')
    .to('.hero-title em', { '--u': 1, duration: 1, ease: 'expo.inOut' }, '-=.7')
    .from('.hero-sub', { y: 40, autoAlpha: 0, duration: 1 }, '-=.9')
    .from('.hero-ctas .btn', { y: 50, scale: 0.7, autoAlpha: 0, duration: 0.9, ease: 'back.out(2.2)', stagger: 0.12 }, '-=.8')
    .from('.hero-points li', { x: () => -40 * dir(), autoAlpha: 0, duration: 0.7, stagger: 0.1 }, '-=.6')
    .from('.ticker', { yPercent: 100, autoAlpha: 0, duration: 0.9 }, '-=.6')
    .from('.wa-float', { scale: 0, rotate: -200, duration: 1, ease: 'back.out(2)' }, '-=.5');

  const dash = $('.dash');
  if (dash && getComputedStyle(dash).display !== 'none') {
    const line = $('.dash-line');
    const len = line.getTotalLength();
    gsap.set(line, { strokeDasharray: len, strokeDashoffset: len });
    intro
      .from(dash, { y: 90, rotateY: -28 * dir(), rotateX: 16, autoAlpha: 0, transformPerspective: 1000, duration: 1.6 }, 0.35)
      .to(line, { strokeDashoffset: 0, duration: 1.8, ease: 'power2.inOut' }, 0.8)
      .from('.dash-area', { autoAlpha: 0, duration: 1.2 }, 1.4)
      .from('.dash-row b i', { scaleX: 0, duration: 1.2, stagger: 0.15, ease: 'expo.out' }, 1.2)
      .from('.dash-toast', { y: 30, scale: 0.6, autoAlpha: 0, duration: 0.8, ease: 'back.out(2.4)' }, 2);
    intro.add(liveDash, '+=0.2');
  }

  const seen = (() => { try { return sessionStorage.getItem('og-seen'); } catch { return null; } })();
  try { sessionStorage.setItem('og-seen', '1'); } catch { /* private mode */ }
  const speed = seen ? 0.45 : 1;
  const counter = { v: 0 };
  const num = $('#loaderNum');
  gsap.timeline({ onComplete: () => loader.remove() })
    .from('.loader-mark', { scale: 0.6, autoAlpha: 0, filter: 'blur(14px)', duration: 0.9 * speed, ease: 'expo.out' })
    .to(counter, { v: 100, duration: 1.4 * speed, ease: 'power2.inOut', onUpdate: () => { num.textContent = Math.round(counter.v); } }, 0)
    .to('.loader-bar i', { scaleX: 1, duration: 1.4 * speed, ease: 'power2.inOut' }, 0)
    .to('.loader-inner', { scale: 0.85, autoAlpha: 0, duration: 0.45, ease: 'power3.in' })
    .to('.lp-black', { yPercent: -100, duration: 0.9, ease: 'expo.inOut' }, '-=.1')
    .to('.lp-red', { yPercent: -100, duration: 0.9, ease: 'expo.inOut' }, '-=.75')
    .add(() => { html.classList.remove('loading'); intro.play(); ScrollTrigger.refresh(); }, '-=.75');

  // ══════════════ LIVE DASHBOARD LOOP ══════════════
  function liveDash() {
    const line = $('.dash-line');
    const area = $('.dash-area');
    if (!line) return;
    const xs = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300];
    const ys = { ...[100, 92, 96, 78, 82, 60, 64, 42, 46, 22, 10] };
    const draw = () => {
      const pts = xs.map((x, i) => `${x},${ys[i].toFixed(1)}`);
      line.setAttribute('d', `M${pts.join(' L')}`);
      area.setAttribute('d', `M${pts.join(' L')} L300,120 L0,120 Z`);
    };
    gsap.set(line, { strokeDasharray: 'none' });
    const next = () => {
      const target = {};
      let y = 104;
      xs.forEach((_, i) => { y = Math.max(8, Math.min(108, y - gsap.utils.random(0, 17) + (i % 2 ? 7 : 0))); target[i] = i === 0 ? gsap.utils.random(90, 108) : y; });
      gsap.to(ys, { ...target, duration: 1.6, ease: 'power3.inOut', onUpdate: draw });
      $$('.dash-row b i').forEach((b) => gsap.to(b, { '--w': gsap.utils.random(0.35, 0.98), duration: 1.4, ease: 'expo.inOut' }));
    };
    gsap.delayedCall(0.5, function loop() { next(); gsap.delayedCall(2.6, loop); });
    gsap.timeline({ repeat: -1, repeatDelay: 2.2, delay: 1.5 })
      .to('.dash-toast', { y: 20, scale: 0.8, autoAlpha: 0, duration: 0.35, ease: 'power2.in' })
      .to('.dash-toast', { y: 0, scale: 1, autoAlpha: 1, duration: 0.7, ease: 'back.out(2.6)' }, '+=0.8')
      .from('.dash-check', { rotate: -180, scale: 0, duration: 0.6, ease: 'back.out(3)' }, '<.15');
  }

  // ══════════════ GLOBAL: progress, nav, cursor ══════════════
  gsap.to('.progress', { scaleX: 1, ease: 'none', scrollTrigger: { start: 0, end: 'max', scrub: 0.3 } });

  const nav = $('.nav');
  let navHidden = false;
  ScrollTrigger.create({
    start: 0, end: 'max',
    onUpdate: (self) => {
      const hide = self.direction === 1 && self.scroll() > 140 && $('#burger').getAttribute('aria-expanded') !== 'true';
      if (hide === navHidden) return;
      navHidden = hide;
      gsap.to(nav, { yPercent: hide ? -180 : 0, duration: 0.45, ease: 'power3.out', overwrite: 'auto' });
    },
  });

  if (fine) {
    const dot = Object.assign(document.createElement('div'), { className: 'cursor-dot' });
    const ring = Object.assign(document.createElement('div'), { className: 'cursor-ring' });
    document.body.append(dot, ring);
    gsap.set([dot, ring], { autoAlpha: 0 });
    const dx = gsap.quickTo(dot, 'x', { duration: 0.1 }), dy = gsap.quickTo(dot, 'y', { duration: 0.1 });
    const rx = gsap.quickTo(ring, 'x', { duration: 0.45, ease: 'power3' }), ry = gsap.quickTo(ring, 'y', { duration: 0.45, ease: 'power3' });
    addEventListener('pointermove', (e) => { gsap.to([dot, ring], { autoAlpha: 1, duration: 0.3, overwrite: 'auto' }); dx(e.clientX); dy(e.clientY); rx(e.clientX); ry(e.clientY); }, { passive: true });
    document.addEventListener('pointerleave', () => gsap.to([dot, ring], { autoAlpha: 0, duration: 0.3 }));
    document.addEventListener('pointerover', (e) => {
      const hot = e.target.closest('a, button, select, input, textarea, .card, .why-list li');
      gsap.to(ring, { scale: hot ? 1.9 : 1, duration: 0.35, ease: 'power3.out' });
      gsap.to(dot, { scale: hot ? 0 : 1, duration: 0.25 });
    });
    addEventListener('pointerdown', () => gsap.to(ring, { scale: 0.7, duration: 0.15 }));
    addEventListener('pointerup', () => gsap.to(ring, { scale: 1, duration: 0.4, ease: 'elastic.out(1,.4)' }));

    // magnetic buttons
    $$('.btn, .wa-float, .lang, .nav .brand').forEach((el) => {
      const s = el.classList.contains('wa-float') ? 0.45 : 0.3;
      el.addEventListener('pointermove', (e) => {
        const r = el.getBoundingClientRect();
        gsap.to(el, { x: (e.clientX - r.left - r.width / 2) * s, y: (e.clientY - r.top - r.height / 2) * s, duration: 0.4, ease: 'power3.out' });
      });
      el.addEventListener('pointerleave', () => gsap.to(el, { x: 0, y: 0, duration: 0.9, ease: 'elastic.out(1,.35)' }));
    });

    // hero parallax with the mouse
    const hero = $('.hero');
    const layers = [['.hero-grid', 18], ['.orb1', -50], ['.orb2', 40], ['.dash', -22]].map(([s, k]) => [$(s), k]).filter(([el]) => el);
    const movers = layers.map(([el, k]) => ({ k, x: gsap.quickTo(el, 'x', { duration: 1, ease: 'power3' }), y: gsap.quickTo(el, 'y', { duration: 1, ease: 'power3' }) }));
    hero.addEventListener('pointermove', (e) => {
      const r = hero.getBoundingClientRect();
      const px = (e.clientX - r.left) / r.width - 0.5, py = (e.clientY - r.top) / r.height - 0.5;
      movers.forEach((m) => { m.x(px * m.k); m.y(py * m.k); });
      if (dash && !intro.isActive()) gsap.to(dash, { rotateY: px * 18, rotateX: -py * 14, transformPerspective: 1000, duration: 0.8, ease: 'power3.out', overwrite: 'auto' });
    });

    // 3D tilt + spotlight on cards
    $$('.card').forEach((c) => {
      c.addEventListener('pointermove', (e) => {
        const r = c.getBoundingClientRect();
        const px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
        c.style.setProperty('--mx', `${px * 100}%`);
        c.style.setProperty('--my', `${py * 100}%`);
        gsap.to(c, { rotateY: (px - 0.5) * 16, rotateX: -(py - 0.5) * 14, z: 30, duration: 0.5, ease: 'power3.out', overwrite: 'auto' });
      });
      c.addEventListener('pointerleave', () => gsap.to(c, { rotateY: 0, rotateX: 0, z: 0, duration: 0.9, ease: 'elastic.out(1,.5)', overwrite: 'auto' }));
    });
  }

  // ══════════════ HERO ON SCROLL ══════════════
  gsap.to('.hero-inner', { yPercent: 28, autoAlpha: 0.15, ease: 'none', scrollTrigger: { trigger: '.hero', start: 'top top', end: 'bottom top', scrub: true } });
  if (dash) gsap.to(dash, { yPercent: -40, ease: 'none', scrollTrigger: { trigger: '.hero', start: 'top top', end: 'bottom top', scrub: true } });

  // ══════════════ LOGO STAGE ══════════════
  const stage = $('.logo-stage');
  if (stage) {
    const ds = $$('.ls-d', stage);
    const inner = ds.map((d) => d.firstElementChild);
    gsap.set(inner, { rotate: 45 });
    const scatter = () => {
      gsap.set(ds, {
        x: () => gsap.utils.random(-0.55, 0.55) * innerWidth,
        y: () => gsap.utils.random(-0.42, 0.42) * innerHeight,
        rotate: () => gsap.utils.random(-540, 540),
        scale: () => gsap.utils.random(2.5, 6),
      });
    };
    scatter();
    const ls = gsap.timeline({
      defaults: { ease: 'none' },
      scrollTrigger: { trigger: stage, start: 'top 85%', end: 'bottom bottom', scrub: 1 },
    });
    // diamonds and a soft glow are visible from the first pixel, so the section is never an empty black screen
    ls.fromTo('.ls-letters', { clipPath: 'inset(0% 0% 0% 100%)', filter: 'blur(18px)', scale: 1.15 }, { clipPath: 'inset(0% 0% 0% 0%)', filter: 'blur(0px)', scale: 1, duration: 1.5, ease: 'power2.inOut' }, 0)
      .to(ds, { x: 0, y: 0, rotate: 0, scale: 1, duration: 1.3, ease: 'expo.inOut', stagger: { each: 0.08, from: 'random' } }, 0.3)
      .fromTo('.ls-glow', { scale: 0.55, autoAlpha: 0.45 }, { scale: 1, autoAlpha: 1, duration: 1.2, ease: 'power2.out' }, 1.1)
      .fromTo('.ls-lines span', { scaleX: 0 }, { scaleX: 1, duration: 1, stagger: 0.12, ease: 'power3.out' }, 1.5)
      .to(ds, { scale: 1.8, duration: 0.2, stagger: 0.04, ease: 'power2.out' }, 2.05)
      .to(ds, { scale: 1, duration: 0.35, stagger: 0.04, ease: 'back.out(3)' }, 2.25)
      .fromTo('.ls-tag', { y: 50, autoAlpha: 0, letterSpacing: () => (rtl() ? '0em' : '0.35em') }, { y: 0, autoAlpha: 1, letterSpacing: '0em', duration: 0.8, ease: 'power3.out' }, 2.2)
      .to({}, { duration: 0.7 })
      .to('.ls-logo', { scale: 0.9, yPercent: -6, duration: 0.6, ease: 'power1.in' })
      .to('.ls-tag', { autoAlpha: 0.4, duration: 0.6 }, '<');
    // the diamonds keep twinkling once they are in place
    inner.forEach((b) => gsap.to(b, { scale: 1.35, duration: gsap.utils.random(0.6, 1.1), repeat: -1, yoyo: true, ease: 'sine.inOut', delay: gsap.utils.random(0, 1.5) }));
    if (fine) {
      const logo = $('.ls-logo');
      stage.addEventListener('pointermove', (e) => {
        const r = stage.getBoundingClientRect();
        const px = (e.clientX - r.left) / r.width - 0.5, py = (e.clientY - r.top) / r.height - 0.5;
        gsap.to(logo, { rotateY: px * 16, rotateX: -py * 12, transformPerspective: 1200, duration: 0.8, ease: 'power3.out', overwrite: 'auto' });
        gsap.to('.ls-glow', { x: px * 120, y: py * 120, duration: 1.2, ease: 'power3.out', overwrite: 'auto' });
      });
    }
  }

  // ticker: scroll speed skews it and speeds it up
  const track = $('#ticker');
  const tickerAnim = () => track.getAnimations?.()[0];
  let skew = 0;
  ScrollTrigger.create({
    onUpdate: (self) => {
      const v = gsap.utils.clamp(-1, 1, self.getVelocity() / 2500);
      const a = tickerAnim();
      if (a) a.playbackRate = 1 + Math.abs(v) * 5;
      skew = v * -14;
    },
  });
  gsap.ticker.add(() => {
    skew *= 0.9;
    gsap.set('#ticker span', { skewX: skew });
    const a = tickerAnim();
    if (a && a.playbackRate > 1) a.playbackRate = Math.max(1, a.playbackRate * 0.96);
  });

  // ══════════════ SECTION HEADINGS ══════════════
  const revealHead = (h, quick) => gsap.fromTo($$('.wi', h), { yPercent: 115, rotate: 5 }, { yPercent: 0, rotate: 0, duration: quick ? 0.8 : 1.2, ease: 'expo.out', stagger: quick ? 0.03 : 0.07 });
  heads.forEach((h) => {
    gsap.set($$('.wi', h), { yPercent: 115 });
    ScrollTrigger.create({ trigger: h, start: 'top 88%', once: true, onEnter: () => { h.dataset.in = '1'; revealHead(h); } });
  });
  $$('.kicker').forEach((k) => {
    gsap.fromTo(k, { '--k': 0, autoAlpha: 0, x: -30 * dir() }, { '--k': 1, autoAlpha: 1, x: 0, duration: 1, ease: 'expo.out', scrollTrigger: { trigger: k, start: 'top 90%', once: true } });
  });
  $$('.section .lead').forEach((l) => {
    gsap.from(l, { y: 40, autoAlpha: 0, duration: 1.1, ease: 'expo.out', scrollTrigger: { trigger: l, start: 'top 90%', once: true } });
  });

  // ══════════════ SERVICES ══════════════
  gsap.set('.card', { y: 120, rotateX: -30, autoAlpha: 0, transformPerspective: 1000, transformOrigin: '50% 100%' });
  ScrollTrigger.batch('.card', {
    start: 'top 92%', once: true,
    onEnter: (batch) => {
      gsap.to(batch, { y: 0, rotateX: 0, autoAlpha: 1, duration: 1.3, ease: 'expo.out', stagger: 0.12 });
      batch.forEach((c, i) => gsap.delayedCall(0.15 + i * 0.12, () => scramble($('.card-num', c), $('.card-num', c).textContent)));
      gsap.from(batch.map((c) => $('.card-big', c)), { scale: 0.4, autoAlpha: 0, rotate: -15 * dir(), duration: 1.4, ease: 'expo.out', stagger: 0.12 });
    },
  });

  // mega marquee moves with the scroll
  gsap.fromTo('.mega-track', { xPercent: 0 }, { xPercent: -38, ease: 'none', scrollTrigger: { trigger: '.mega', start: 'top bottom', end: 'bottom top', scrub: 0.6 } });
  gsap.from('.mega-track .star', { rotate: -360, ease: 'none', scrollTrigger: { trigger: '.mega', start: 'top bottom', end: 'bottom top', scrub: 0.6 } });

  // ══════════════ PROCESS ══════════════
  const steps = $$('.step');
  const sweep = gsap.timeline({ scrollTrigger: { trigger: '.steps', start: 'top 80%', end: 'bottom 45%', scrub: 0.8 } });
  steps.forEach((s, i) => {
    sweep.to(s, { '--s': 1, ease: 'none', duration: 1, onStart: () => s.classList.add('lit'), onReverseComplete: () => s.classList.remove('lit') }, i);
  });
  gsap.set(steps, { y: 70, autoAlpha: 0 });
  ScrollTrigger.batch(steps, {
    start: 'top 90%', once: true,
    onEnter: (batch) => {
      gsap.to(batch, { y: 0, autoAlpha: 1, duration: 1.1, ease: 'expo.out', stagger: 0.15 });
      batch.forEach((s, i) => gsap.delayedCall(i * 0.15, () => scramble($('.step-n', s), $('.step-n', s).textContent, 1.1)));
    },
  });

  // ══════════════ WHY ══════════════
  gsap.from('.why-copy .btn', { y: 40, scale: 0.8, autoAlpha: 0, duration: 1, ease: 'back.out(2)', scrollTrigger: { trigger: '.why-copy .btn', start: 'top 92%', once: true } });
  const whyItems = $$('.why-list li');
  gsap.set(whyItems, { x: () => 90 * dir(), autoAlpha: 0, rotate: () => 3 * dir() });
  ScrollTrigger.batch(whyItems, {
    start: 'top 92%', once: true,
    onEnter: (batch) => {
      gsap.to(batch, { x: 0, rotate: 0, autoAlpha: 1, duration: 1.1, ease: 'expo.out', stagger: 0.12 });
      gsap.fromTo(batch.map((li) => $('.why-ico', li)), { rotate: -540, scale: 0 }, { rotate: 0, scale: 1, duration: 1.4, ease: 'expo.out', stagger: 0.12 });
    },
  });
  whyItems.forEach((li) => li.addEventListener('pointerenter', () => gsap.fromTo($('.why-ico', li), { rotate: 0 }, { rotate: 360, scale: 1.4, duration: 0.7, ease: 'back.out(2)', onComplete: () => gsap.to($('.why-ico', li), { scale: 1, duration: 0.3 }) })));

  // ══════════════ REQUEST ══════════════
  gsap.fromTo('#request', { clipPath: 'inset(6% 5% 6% 5% round 48px)' }, { clipPath: 'inset(0% 0% 0% 0% round 0px)', ease: 'none', scrollTrigger: { trigger: '#request', start: 'top bottom', end: 'top 25%', scrub: true } });
  gsap.from('.form', { y: 140, rotate: () => 5 * dir(), autoAlpha: 0, duration: 1.4, ease: 'expo.out', scrollTrigger: { trigger: '.form', start: 'top 92%', once: true } });
  gsap.from('.form .field, .form-foot', { y: 24, autoAlpha: 0, duration: 0.7, ease: 'power3.out', stagger: 0.05, scrollTrigger: { trigger: '.form', start: 'top 80%', once: true } });
  gsap.from('.request-points li', { x: () => -50 * dir(), autoAlpha: 0, duration: 0.9, ease: 'expo.out', stagger: 0.12, scrollTrigger: { trigger: '.request-points', start: 'top 92%', once: true } });

  // ══════════════ CONTACT + FOOTER ══════════════
  gsap.set('.contact-item', { y: 60, scale: 0.88, autoAlpha: 0 });
  ScrollTrigger.batch('.contact-item', { start: 'top 94%', once: true, onEnter: (b) => gsap.to(b, { y: 0, scale: 1, autoAlpha: 1, duration: 1, ease: 'back.out(1.6)', stagger: 0.08 }) });
  gsap.from('.footer-row > *', { y: 30, autoAlpha: 0, duration: 0.9, ease: 'expo.out', stagger: 0.1, scrollTrigger: { trigger: '.footer', start: 'top 98%', once: true } });

  // WhatsApp button wiggle every few seconds
  gsap.timeline({ repeat: -1, repeatDelay: 5, delay: 6 })
    .to('.wa-float svg', { rotate: 14, duration: 0.07, repeat: 7, yoyo: true, ease: 'none' })
    .to('.wa-float svg', { rotate: 0, duration: 0.2 });

  // success screen of the form
  const done = $('#done');
  new MutationObserver(() => {
    if (done.hidden) return;
    gsap.timeline()
      .from(done, { scale: 0.85, autoAlpha: 0, duration: 0.8, ease: 'back.out(1.8)' })
      .from('.done-ico', { scale: 0, rotate: -270, duration: 1, ease: 'back.out(2.5)' }, '<.1')
      .from('.done > :not(.done-ico)', { y: 20, autoAlpha: 0, stagger: 0.1, duration: 0.6 }, '<.3');
  }).observe(done, { attributes: true, attributeFilter: ['hidden'] });

  // ══════════════ LANGUAGE SWITCH ══════════════
  document.addEventListener('og:lang', () => {
    heroParts.forEach(split);
    heads.forEach(split);
    gsap.fromTo(heroWords(), { yPercent: 120 }, { yPercent: 0, duration: 0.9, ease: 'expo.out', stagger: 0.06 });
    heads.forEach((h) => { if (h.dataset.in) revealHead(h, true); else gsap.set($$('.wi', h), { yPercent: 115 }); });
    gsap.fromTo('main', { autoAlpha: 0.4 }, { autoAlpha: 1, duration: 0.6 });
    ScrollTrigger.refresh();
  });

  // smooth scrolling for in-page links (CSS smooth scrolling is off while animating)
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="#"]');
    const target = a && a.getAttribute('href').length > 1 && document.querySelector(a.getAttribute('href'));
    if (!target) return;
    e.preventDefault();
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    history.replaceState(null, '', a.getAttribute('href'));
  });

  addEventListener('load', () => ScrollTrigger.refresh());
})();
