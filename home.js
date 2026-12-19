/* 孙载博 · 作品集 2026 — 交互脚本（无依赖）
   1) 横条：自动滚动 / 暂停 / 拖动 / 上一张下一张 / 进度
   2) 灯箱：画廊分组、缩放、平移、双指、长卷
   3) 手机目录、页头进度、复制邮箱 */

(() => {
  'use strict';

  const doc = document;
  const root = doc.documentElement;
  const reducedMq = window.matchMedia('(prefers-reduced-motion: reduce)');
  const mobileMq = window.matchMedia('(max-width: 900px)');
  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

  /* ============================================================
     页头进度 + 复制邮箱
     ============================================================ */
  const progressBar = doc.getElementById('progress-bar');
  let progressFrame = 0;

  function updateProgress() {
    progressFrame = 0;
    if (!progressBar) return;
    const max = root.scrollHeight - window.innerHeight;
    const y = window.scrollY || root.scrollTop || 0;
    progressBar.style.transform = `scaleX(${max > 0 ? clamp(y / max, 0, 1) : 0})`;
  }
  function requestProgress() {
    if (!progressFrame) progressFrame = requestAnimationFrame(updateProgress);
  }
  window.addEventListener('scroll', requestProgress, { passive: true });
  window.addEventListener('resize', requestProgress);
  updateProgress();

  const copyBtn = doc.querySelector('[data-copy-email]');
  const copyFeedback = doc.querySelector('.copy-feedback');
  let copyTimer = 0;

  function legacyCopy(value) {
    const ta = doc.createElement('textarea');
    ta.value = value;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
    doc.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = doc.execCommand('copy'); } catch (err) { ok = false; }
    ta.remove();
    return ok;
  }

  if (copyBtn && copyFeedback) {
    copyBtn.addEventListener('click', async () => {
      const value = copyBtn.getAttribute('data-copy-email') || '';
      let ok = false;
      if (navigator.clipboard && window.isSecureContext) {
        try {
          await navigator.clipboard.writeText(value);
          ok = true;
        } catch (err) { ok = false; }
      }
      if (!ok) ok = legacyCopy(value);
      copyBtn.focus({ preventScroll: true });
      copyFeedback.textContent = ok ? '已复制到剪贴板' : '复制失败，请手动选择邮箱';
      window.clearTimeout(copyTimer);
      copyTimer = window.setTimeout(() => { copyFeedback.textContent = ''; }, 2400);
    });
  }

  /* ============================================================
     对话框公共：锁定页面滚动、打开时停掉横条自动滚动
     ============================================================ */
  function syncDialogLock() {
    if (doc.querySelector('dialog[open]')) {
      root.classList.add('dialog-open');
    } else {
      root.classList.remove('dialog-open');
      /* 灯箱或目录关掉后，让视口内的横条按各自状态恢复自动滚动 */
      railLast = 0;
      scheduleRailLoop();
    }
  }

  /* ============================================================
     手机目录
     ============================================================ */
  const menu = doc.getElementById('mobile-menu');
  const menuBtn = doc.querySelector('.menu-btn');
  let menuOpener = null;
  let menuSkipRestore = false;

  function openMenu() {
    if (!menu || menu.open) return;
    menuOpener = doc.activeElement;
    menu.showModal();
    root.classList.add('dialog-open');
    if (menuBtn) menuBtn.setAttribute('aria-expanded', 'true');
  }

  function closeMenu(restoreFocus) {
    if (!menu || !menu.open) return;
    menuSkipRestore = !restoreFocus;
    menu.close();
    syncDialogLock();
    if (menuBtn) menuBtn.setAttribute('aria-expanded', 'false');
  }

  if (menu && menuBtn) {
    menuBtn.addEventListener('click', openMenu);
    menu.addEventListener('click', (event) => {
      const closeButton = event.target.closest('[data-menu-close]');
      if (closeButton) {
        closeMenu(true);
        return;
      }
      const link = event.target.closest('a[href]');
      if (!link || !menu.contains(link)) return;
      const href = link.getAttribute('href') || '';
      if (href.charAt(0) !== '#') {
        closeMenu(true);
        return;
      }
      event.preventDefault();
      closeMenu(false);
      const target = href === '#top' ? doc.body : doc.querySelector(href);
      if (!target) return;
      const behavior = reducedMq.matches ? 'auto' : 'smooth';
      if (href === '#top') {
        window.scrollTo({ top: 0, behavior });
      } else {
        target.scrollIntoView({ behavior, block: 'start' });
      }
      if (window.history && history.pushState) history.pushState(null, '', href);
      /* 把键盘焦点放到目的地上，避免关掉目录后焦点留在已关闭的对话框里 */
      if (href !== '#top') {
        target.setAttribute('tabindex', '-1');
        target.focus({ preventScroll: true });
        target.addEventListener('blur', () => target.removeAttribute('tabindex'), { once: true });
      }
    });
    menu.addEventListener('close', () => {
      syncDialogLock();
      if (menuBtn) menuBtn.setAttribute('aria-expanded', 'false');
      if (!menuSkipRestore && menuOpener && doc.contains(menuOpener)) {
        menuOpener.focus({ preventScroll: true });
      }
      menuSkipRestore = false;
      menuOpener = null;
    });
    mobileMq.addEventListener('change', (event) => {
      if (!event.matches && menu.open) closeMenu(true);
    });
  }

  /* ============================================================
     横条
     ============================================================ */
  const rails = Array.from(doc.querySelectorAll('[data-rail]')).map((el) => {
    const scroller = el.querySelector('.rail-scroller');
    const track = el.querySelector('.rail-track');
    const toggle = el.querySelector('[data-rail-toggle]');
    const prev = el.querySelector('[data-rail-prev]');
    const next = el.querySelector('[data-rail-next]');
    const bar = el.querySelector('.rail-progress i');
    const rail = {
      el, scroller, track, toggle, prev, next, bar,
      inView: false,
      paused: false,
      hovered: false,
      focusHeld: false,
      dragging: false,
      drag: null,
      suppressClickUntil: 0,
      scrollRaf: 0,
      carry: 0
    };
    if (toggle) toggle.hidden = reducedMq.matches;
    return rail;
  }).filter((rail) => rail.scroller);

  const railByScroller = new Map(rails.map((rail) => [rail.scroller, rail]));

  function railMax(rail) {
    return Math.max(0, rail.scroller.scrollWidth - rail.scroller.clientWidth);
  }
  function railAtEnd(rail) {
    const max = railMax(rail);
    return max > 1 && rail.scroller.scrollLeft >= max - 0.75;
  }
  function updateRailProgress(rail) {
    const max = railMax(rail);
    if (rail.bar) {
      const ratio = max > 0 ? clamp(rail.scroller.scrollLeft / max, 0, 1) : 1;
      rail.bar.style.width = `${(ratio * 100).toFixed(2)}%`;
    }
  }
  function updateRailButton(rail) {
    if (!rail.toggle) return;
    const atEnd = railAtEnd(rail);
    const label = rail.paused ? '继续' : '暂停';
    rail.toggle.textContent = label;
    rail.toggle.setAttribute(
      'aria-label',
      rail.paused ? (atEnd ? '重新从开头播放自动滚动' : '继续自动滚动') : '暂停自动滚动'
    );
  }
  function railCanAuto(rail) {
    return !reducedMq.matches
      && !rail.paused
      && !rail.hovered
      && !rail.focusHeld
      && !rail.dragging
      && rail.inView
      && !root.classList.contains('dialog-open');
  }
  function railPause(rail) {
    rail.paused = true;
    rail.carry = 0;
    updateRailButton(rail);
  }
  function railContinue(rail) {
    if (railAtEnd(rail)) rail.scroller.scrollLeft = 0;
    rail.paused = false;
    rail.carry = 0;
    updateRailButton(rail);
    scheduleRailLoop();
  }
  function updateRailToggleVisibility() {
    for (const rail of rails) {
      if (rail.toggle) rail.toggle.hidden = reducedMq.matches;
    }
  }

  /* 自动滚动：一个共享的 rAF 循环 */
  let railFrame = 0;
  let railLast = 0;

  function railTick(ts) {
    railFrame = 0;
    if (doc.hidden) {
      railLast = 0;
      return;
    }
    const dt = railLast ? Math.min((ts - railLast) / 1000, 0.06) : 0;
    railLast = ts;
    let running = false;
    const speed = mobileMq.matches ? 28 : 48;

    for (const rail of rails) {
      if (!railCanAuto(rail)) continue;
      const max = railMax(rail);
      if (max <= 0) {
        railPause(rail);
        continue;
      }
      if (rail.scroller.scrollLeft >= max - 0.75) {
        railPause(rail);
        continue;
      }
      running = true;
      /* 高刷新率下每帧增量不足 1px，浏览器会把 scrollLeft 取整回原值；
         这里把不足 1px 的余量累计起来，凑够整像素再滚。 */
      rail.carry += speed * dt;
      const step = Math.floor(rail.carry);
      if (step > 0) {
        rail.carry -= step;
        rail.scroller.scrollLeft = Math.min(max, rail.scroller.scrollLeft + step);
      }
    }
    if (running) scheduleRailLoop();
    else railLast = 0;
  }

  function scheduleRailLoop() {
    if (!railFrame) railFrame = requestAnimationFrame(railTick);
  }

  if (rails.length) {
    for (const rail of rails) {
      const scroller = rail.scroller;

      /* hover / focus 只在横条内容上临时暂停，不拦暂停按钮的焦点 */
      scroller.addEventListener('pointerenter', (event) => {
        if (event.pointerType !== 'mouse') return;
        rail.hovered = true;
      });
      scroller.addEventListener('pointerleave', (event) => {
        if (event.pointerType !== 'mouse') return;
        rail.hovered = false;
        scheduleRailLoop();
      });
      /* 只有键盘焦点（:focus-visible）才按住自动滚动，鼠标点开灯箱后焦点回来不拦 */
      scroller.addEventListener('focusin', (event) => {
        rail.focusHeld = !!(event.target && event.target.matches && event.target.matches(':focus-visible'));
      });
      scroller.addEventListener('focusout', (event) => {
        if (event.relatedTarget && scroller.contains(event.relatedTarget)) return;
        rail.focusHeld = false;
        scheduleRailLoop();
      });

      /* 暂停 / 继续 */
      rail.toggle?.addEventListener('click', () => {
        if (rail.paused) railContinue(rail);
        else railPause(rail);
      });

      /* 上一张 / 下一张 */
      const step = () => Math.max(240, Math.round(scroller.clientWidth * 0.74));
      const go = (direction) => {
        railPause(rail);
        scroller.scrollBy({
          left: direction * step(),
          behavior: reducedMq.matches ? 'auto' : 'smooth'
        });
      };
      rail.prev?.addEventListener('click', () => go(-1));
      rail.next?.addEventListener('click', () => go(1));

      /* 鼠标 / 触控拖动；不设置 pointer capture，保住点击打开灯箱 */
      scroller.addEventListener('dragstart', (event) => event.preventDefault());
      scroller.querySelectorAll('img').forEach((img) => { img.draggable = false; });

      scroller.addEventListener('pointerdown', (event) => {
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        if (rail.drag) return;
        rail.drag = {
          id: event.pointerId,
          pointerType: event.pointerType,
          startX: event.clientX,
          scrollStart: scroller.scrollLeft,
          moved: false
        };
        if (event.pointerType !== 'mouse') railPause(rail);
      });

      const onMove = (event) => {
        const drag = rail.drag;
        if (!drag || drag.id !== event.pointerId) return;
        const dx = event.clientX - drag.startX;
        if (!drag.moved) {
          if (Math.abs(dx) < 6) return;
          drag.moved = true;
          rail.dragging = true;
          scroller.classList.add('is-dragging');
          if (drag.pointerType === 'mouse') railPause(rail);
        }
        scroller.scrollLeft = drag.scrollStart - dx;
        if (event.cancelable) event.preventDefault();
      };

      const endDrag = (event) => {
        const drag = rail.drag;
        if (!drag || drag.id !== event.pointerId) return;
        if (drag.moved) {
          rail.suppressClickUntil = performance.now() + 260;
          scroller.classList.remove('is-dragging');
        }
        rail.dragging = false;
        rail.drag = null;
        scheduleRailLoop();
      };

      window.addEventListener('pointermove', onMove, { passive: false });
      window.addEventListener('pointerup', endDrag);
      window.addEventListener('pointercancel', endDrag);

      scroller.addEventListener('click', (event) => {
        if (performance.now() < rail.suppressClickUntil) {
          event.preventDefault();
          event.stopPropagation();
        }
      }, true);

      scroller.addEventListener('scroll', () => {
        if (rail.scrollRaf) return;
        rail.scrollRaf = requestAnimationFrame(() => {
          rail.scrollRaf = 0;
          updateRailProgress(rail);
          if (!rail.paused && railAtEnd(rail)) railPause(rail);
        });
      }, { passive: true });

      if ('IntersectionObserver' in window) {
        const observer = new IntersectionObserver((entries) => {
          for (const entry of entries) {
            rail.inView = entry.isIntersecting;
          }
          if (rail.inView) scheduleRailLoop();
        }, { threshold: 0.25 });
        observer.observe(rail.el);
      } else {
        rail.inView = true;
        scheduleRailLoop();
      }

      updateRailProgress(rail);
      updateRailButton(rail);
    }

    /* 首屏以外的横条在进入视口时由 IntersectionObserver 启动；先跑一轮，处理视口内的情况 */
    scheduleRailLoop();
    window.addEventListener('resize', () => {
      for (const rail of rails) {
        updateRailProgress(rail);
        updateRailButton(rail);
      }
      scheduleRailLoop();
    }, { passive: true });
  }

  doc.addEventListener('visibilitychange', () => {
    if (!doc.hidden) {
      railLast = 0;
      scheduleRailLoop();
    }
  });

  reducedMq.addEventListener('change', () => {
    updateRailToggleVisibility();
    for (const rail of rails) updateRailButton(rail);
    railLast = 0;
    scheduleRailLoop();
  });

  /* ============================================================
     三联：≤900 横滑（16:08 按反馈恢复大尺寸）；鼠标可拖动，
     方向按钮与进度沿用横条的手感；触屏走原生滑动，不抢手势
     ============================================================ */
  const triptych = doc.querySelector('.triptych');
  if (triptych) {
    const triptychNav = doc.querySelector('[data-triptych-nav]');
    const triPrev = triptychNav ? triptychNav.querySelector('[data-triptych-prev]') : null;
    const triNext = triptychNav ? triptychNav.querySelector('[data-triptych-next]') : null;
    const triBar = triptychNav ? triptychNav.querySelector('[data-triptych-bar]') : null;
    let triRaf = 0;
    let triDrag = null;

    const triMax = () => Math.max(0, triptych.scrollWidth - triptych.clientWidth);
    const triUpdate = () => {
      const max = triMax();
      if (triptychNav) triptychNav.hidden = max <= 1;
      if (triBar) {
        const ratio = max > 0 ? clamp(triptych.scrollLeft / max, 0, 1) : 1;
        triBar.style.width = `${(ratio * 100).toFixed(2)}%`;
      }
    };
    const triGo = (direction) => {
      const step = Math.max(240, Math.round(triptych.clientWidth * 0.74));
      triptych.scrollBy({
        left: direction * step,
        behavior: reducedMq.matches ? 'auto' : 'smooth'
      });
    };
    triPrev?.addEventListener('click', () => triGo(-1));
    triNext?.addEventListener('click', () => triGo(1));

    /* 鼠标 / 手写笔拖动；触屏保留浏览器原生横滑 */
    triptych.addEventListener('dragstart', (event) => event.preventDefault());
    triptych.querySelectorAll('img').forEach((img) => { img.draggable = false; });
    triptych.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'touch') return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      if (triMax() <= 1 || triDrag) return;
      triDrag = {
        id: event.pointerId,
        startX: event.clientX,
        scrollStart: triptych.scrollLeft,
        moved: false
      };
    });

    const triMove = (event) => {
      if (!triDrag || triDrag.id !== event.pointerId) return;
      const dx = event.clientX - triDrag.startX;
      if (!triDrag.moved) {
        if (Math.abs(dx) < 6) return;
        triDrag.moved = true;
        triptych.classList.add('is-dragging');
      }
      triptych.scrollLeft = triDrag.scrollStart - dx;
      if (event.cancelable) event.preventDefault();
    };
    const triEnd = (event) => {
      if (!triDrag || triDrag.id !== event.pointerId) return;
      if (triDrag.moved) {
        triptych.dataset.suppressClick = String(performance.now() + 260);
        triptych.classList.remove('is-dragging');
      }
      triDrag = null;
    };
    window.addEventListener('pointermove', triMove, { passive: false });
    window.addEventListener('pointerup', triEnd);
    window.addEventListener('pointercancel', triEnd);
    triptych.addEventListener('click', (event) => {
      const until = Number(triptych.dataset.suppressClick || 0);
      if (performance.now() < until) {
        event.preventDefault();
        event.stopPropagation();
      }
    }, true);

    triptych.addEventListener('scroll', () => {
      if (triRaf) return;
      triRaf = requestAnimationFrame(() => {
        triRaf = 0;
        triUpdate();
      });
    }, { passive: true });

    window.addEventListener('resize', triUpdate, { passive: true });
    if ('ResizeObserver' in window) new ResizeObserver(triUpdate).observe(triptych);
    if (doc.fonts && doc.fonts.ready) doc.fonts.ready.then(triUpdate);
    triUpdate();
  }

  /* ============================================================
     灯箱
     ============================================================ */
  const lightbox = doc.getElementById('lightbox');
  if (!lightbox) return;

  const lbImg = doc.getElementById('lb-img');
  const lbMedia = lightbox.querySelector('[data-lb-media]');
  const lbTitle = doc.getElementById('lb-title');
  const lbMeta = doc.getElementById('lb-meta');
  const lbIndexEl = doc.getElementById('lb-index');
  const lbTotalEl = doc.getElementById('lb-total');
  const lbZoomEl = doc.getElementById('lb-zoom');
  const lbHint = doc.getElementById('lb-hint');
  const lbError = doc.getElementById('lb-error');
  const lbPrev = lightbox.querySelector('[data-lb-prev]');
  const lbNext = lightbox.querySelector('[data-lb-next]');
  const lbClose = lightbox.querySelector('[data-lb-close]');
  const lbZoomIn = lightbox.querySelector('[data-lb-zoom-in]');
  const lbZoomOut = lightbox.querySelector('[data-lb-zoom-out]');
  const lbReset = lightbox.querySelector('[data-lb-reset]');

  const pad2 = (n) => String(n).padStart(2, '0');
  const ZOOM_STEPS = [1, 1.5, 2, 3, 4];
  const MAX_ZOOM = 4;

  /* 按 DOM 顺序聚合画廊；data-open 只负责入口，不计入分组 */
  const galleryMap = new Map();
  doc.querySelectorAll('[data-gallery]').forEach((el) => {
    const key = el.getAttribute('data-gallery');
    if (!key) return;
    if (!galleryMap.has(key)) galleryMap.set(key, []);
    const img = el.querySelector('img');
    galleryMap.get(key).push({
      key,
      el,
      href: el.getAttribute('href') || (img && img.getAttribute('src')) || '',
      work: el.getAttribute('data-work') || '',
      title: el.getAttribute('data-title') || (img && img.alt) || '作品',
      meta: el.getAttribute('data-meta') || '',
      alt: (img && img.alt) || el.getAttribute('aria-label') || '',
      type: el.getAttribute('data-type') || '',
      thumb: img ? img.getAttribute('src') : ''
    });
  });

  function itemsForKey(key) {
    if (galleryMap.has(key)) return galleryMap.get(key);
    return null;
  }

  let lbItems = [];
  let lbIndex = 0;
  let lbOpener = null;
  let lbLoadToken = 0;
  let scale = 1;
  let tx = 0;
  let ty = 0;
  const preloaded = new Set();

  function preload(src) {
    if (!src || preloaded.has(src)) return;
    preloaded.add(src);
    const im = new Image();
    im.decoding = 'async';
    im.src = src;
  }

  /* 当前图片在灯箱里的可平移范围。offsetWidth 不受 transform 影响。 */
  function panLimits() {
    if (!lbImg || !lbMedia || lbImg.hidden) return { x: 0, y: 0 };
    const bw = lbImg.offsetWidth * scale;
    const bh = lbImg.offsetHeight * scale;
    return {
      x: Math.max(0, (bw - lbMedia.clientWidth) / 2),
      y: Math.max(0, (bh - lbMedia.clientHeight) / 2)
    };
  }

  function clampPan() {
    const limits = panLimits();
    tx = clamp(tx, -limits.x, limits.x);
    ty = clamp(ty, -limits.y, limits.y);
  }

  function applyTransform(withTransition) {
    if (!lbImg) return;
    lbImg.style.transform = `translate(${tx.toFixed(2)}px, ${ty.toFixed(2)}px) scale(${scale})`;
    if (lbZoomEl) lbZoomEl.textContent = `${Math.round(scale * 100)}%`;
    if (lbMedia) {
      lbMedia.classList.toggle('is-zoomed', scale > 1.001);
      if (withTransition === false) lbMedia.classList.add('is-dragging');
      else lbMedia.classList.remove('is-dragging');
    }
  }

  function resetZoom() {
    scale = 1;
    tx = 0;
    ty = 0;
    if (lbMedia) lbMedia.classList.remove('is-dragging');
    applyTransform();
  }

  function setScale(next) {
    scale = clamp(next, 1, MAX_ZOOM);
    if (scale <= 1.001) {
      scale = 1;
      tx = 0;
      ty = 0;
    } else {
      clampPan();
    }
    applyTransform();
  }

  function zoomIn() {
    const next = ZOOM_STEPS.find((s) => s > scale + 0.01) ?? MAX_ZOOM;
    setScale(next);
  }

  function zoomOut() {
    const next = [...ZOOM_STEPS].reverse().find((s) => s < scale - 0.01) ?? 1;
    setScale(next);
  }

  function toggleZoom() {
    if (scale > 1.01) resetZoom();
    else setScale(2);
  }

  function setHint(item) {
    if (!lbHint) return;
    if (item.type === 'long') {
      lbHint.textContent = '左右拖动查看长卷；双击或双指放大；Esc 关闭';
    } else {
      lbHint.textContent = '双击或双指放大；拖动查看；Esc 关闭';
    }
  }

  function updateCount() {
    if (lbIndexEl) lbIndexEl.textContent = pad2(lbIndex + 1);
    if (lbTotalEl) lbTotalEl.textContent = pad2(lbItems.length);
  }

  function updateNav() {
    const single = lbItems.length <= 1;
    if (lbPrev) lbPrev.hidden = single;
    if (lbNext) lbNext.hidden = single;
    if (lbClose) lbClose.hidden = false;
  }

  function showLoadError() {
    if (lbImg) lbImg.hidden = true;
    if (lbError) {
      lbError.hidden = false;
      lbError.textContent = '图片未能加载。请刷新页面，或关闭灯箱后重试。';
    }
  }

  function renderItem() {
    const item = lbItems[lbIndex];
    if (!item || !lbImg) return;
    lbLoadToken += 1;
    const token = lbLoadToken;

    resetZoom();
    if (lbError) {
      lbError.hidden = true;
      lbError.textContent = '';
    }
    lbImg.hidden = false;
    lbImg.alt = item.alt || item.title || '';
    lbImg.draggable = false;
    lbImg.onload = () => {
      if (token !== lbLoadToken) return;
      applyTransform();
    };
    lbImg.onerror = () => {
      if (token !== lbLoadToken) return;
      showLoadError();
    };

    if (item.type === 'long') lightbox.setAttribute('data-type', 'long');
    else lightbox.removeAttribute('data-type');

    if (lbTitle) lbTitle.textContent = item.title || '作品';
    if (lbMeta) lbMeta.textContent = item.meta || '';
    updateCount();
    updateNav();
    setHint(item);

    lbImg.src = item.href;

    if (lbItems.length > 1) {
      preload(lbItems[(lbIndex + 1) % lbItems.length].href);
      preload(lbItems[(lbIndex - 1 + lbItems.length) % lbItems.length].href);
    }
  }

  function goTo(delta) {
    if (lbItems.length <= 1) return;
    lbIndex = (lbIndex + delta + lbItems.length) % lbItems.length;
    renderItem();
  }

  function openLightbox(key, items, startIndex, opener) {
    if (!items || !items.length) return;
    closeMenu(false);
    lbItems = items;
    lbIndex = clamp(startIndex, 0, items.length - 1);
    lbOpener = opener || null;
    lightbox.dataset.group = key;
    if (!lightbox.open) {
      lightbox.showModal();
      root.classList.add('dialog-open');
    }
    renderItem();
    if (lbClose) lbClose.focus({ preventScroll: true });
  }

  function closeLightbox() {
    if (lightbox.open) lightbox.close();
  }

  function handleTrigger(event) {
    const el = event.currentTarget;
    if (!el || !lightbox) return;
    const key = el.getAttribute('data-gallery') || el.getAttribute('data-open') || '';
    let items = itemsForKey(key);
    if (!items) {
      const img = el.querySelector('img');
      const fallback = {
        key,
        el,
        href: el.getAttribute('href') || '',
        work: el.getAttribute('data-work') || '',
        title: el.getAttribute('data-title') || (img && img.alt) || '作品',
        meta: el.getAttribute('data-meta') || '',
        alt: (img && img.alt) || '',
        type: el.getAttribute('data-type') || '',
        thumb: img ? img.getAttribute('src') : ''
      };
      items = fallback.href ? [fallback] : [];
    }
    if (!items.length) return;
    event.preventDefault();
    let startIndex = 0;
    const work = el.getAttribute('data-work');
    if (work) {
      const found = items.findIndex((item) => item.work === work);
      if (found >= 0) startIndex = found;
    }
    openLightbox(key, items, startIndex, el);
  }

  doc.querySelectorAll('[data-gallery], [data-open]').forEach((el) => {
    el.addEventListener('click', handleTrigger);
  });

  lightbox.addEventListener('click', (event) => {
    if (event.target === lightbox) closeLightbox();
  });

  lightbox.addEventListener('close', () => {
    syncDialogLock();
    lbLoadToken += 1;
    lbItems = [];
    lbIndex = 0;
    resetZoom();
    lbImg.removeAttribute('src');
    lbImg.hidden = false;
    if (lbError) lbError.hidden = true;
    if (lbOpener && doc.contains(lbOpener)) {
      lbOpener.focus({ preventScroll: true });
    }
    lbOpener = null;
    lightbox.removeAttribute('data-type');
    lightbox.removeAttribute('data-group');
  });

  lbClose?.addEventListener('click', closeLightbox);
  lbPrev?.addEventListener('click', () => goTo(-1));
  lbNext?.addEventListener('click', () => goTo(1));
  lbZoomIn?.addEventListener('click', zoomIn);
  lbZoomOut?.addEventListener('click', zoomOut);
  lbReset?.addEventListener('click', resetZoom);

  /* 双击 / 双指 / 拖动 */
  lbMedia.addEventListener('dblclick', (event) => {
    event.preventDefault();
    toggleZoom();
  });

  const pointers = new Map();
  let pinch = null;
  let dragState = null;
  let lastTap = 0;
  let lastTapX = 0;
  let lastTapY = 0;
  let hadPinch = false;

  function pointerAllowed(event) {
    if (!lightbox.open) return false;
    if (lbImg.hidden || !lbImg.naturalWidth) return false;
    if (event.pointerType === 'mouse' && event.button !== 0) return false;
    return true;
  }

  lbMedia.addEventListener('pointerdown', (event) => {
    if (!pointerAllowed(event)) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    try { lbMedia.setPointerCapture(event.pointerId); } catch (err) { /* 忽略 */ }

    if (pointers.size === 1) {
      dragState = {
        id: event.pointerId,
        pointerType: event.pointerType,
        sx: event.clientX,
        sy: event.clientY,
        tx,
        ty,
        moved: false
      };
      hadPinch = false;
    } else if (pointers.size === 2) {
      const pts = [...pointers.values()];
      pinch = {
        dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
        scale,
        tx,
        ty
      };
      dragState = null;
      hadPinch = true;
      lbMedia.classList.add('is-dragging');
    }
  });

  lbMedia.addEventListener('pointermove', (event) => {
    if (!pointers.has(event.pointerId)) return;
    const point = pointers.get(event.pointerId);
    point.x = event.clientX;
    point.y = event.clientY;

    if (pointers.size === 2 && pinch) {
      const pts = [...pointers.values()];
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (pinch.dist > 0) {
        const next = clamp(pinch.scale * (dist / pinch.dist), 1, MAX_ZOOM);
        if (Math.abs(next - scale) > 0.001) {
          scale = next;
          tx = pinch.tx;
          ty = pinch.ty;
          clampPan();
          applyTransform(false);
        }
      }
      if (event.cancelable) event.preventDefault();
      return;
    }

    if (dragState && dragState.id === event.pointerId && pointers.size === 1) {
      const dx = event.clientX - dragState.sx;
      const dy = event.clientY - dragState.sy;
      if (!dragState.moved) {
        if (Math.hypot(dx, dy) < 6) return;
        dragState.moved = true;
        lbMedia.classList.add('is-dragging');
      }
      tx = dragState.tx + dx;
      ty = dragState.ty + dy;
      clampPan();
      applyTransform(false);
      if (event.cancelable) event.preventDefault();
    }
  });

  function endPointer(event) {
    if (!pointers.has(event.pointerId)) return;
    const drag = dragState;
    const wasPinch = hadPinch;
    pointers.delete(event.pointerId);

    if (pointers.size === 0) {
      lbMedia.classList.remove('is-dragging');
      pinch = null;
      dragState = null;
      if (event.type === 'pointerup' && drag && drag.id === event.pointerId && !drag.moved && !wasPinch) {
        if (drag.pointerType === 'touch' || drag.pointerType === 'pen') {
          const now = performance.now();
          if (now - lastTap < 330 && Math.hypot(event.clientX - lastTapX, event.clientY - lastTapY) < 32) {
            lastTap = 0;
            toggleZoom();
          } else {
            lastTap = now;
            lastTapX = event.clientX;
            lastTapY = event.clientY;
          }
        }
      }
    } else if (pointers.size === 1) {
      /* 双指松开一指：不当作拖动或双击，重新给剩下的一指建拖动起点 */
      pinch = null;
      lbMedia.classList.remove('is-dragging');
      hadPinch = true;
      const remaining = [...pointers.entries()][0];
      dragState = {
        id: remaining[0],
        pointerType: 'touch',
        sx: remaining[1].x,
        sy: remaining[1].y,
        tx,
        ty,
        moved: true
      };
    }
    try { lbMedia.releasePointerCapture(event.pointerId); } catch (err) { /* 忽略 */ }
  }
  lbMedia.addEventListener('pointerup', endPointer);
  lbMedia.addEventListener('pointercancel', endPointer);

  /* 方向键：横向能移动时平移，否则翻页；上下键只在竖向有可移动余量时平移 */
  function panBy(dx, dy) {
    tx += dx;
    ty += dy;
    clampPan();
    applyTransform();
  }

  lightbox.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    const key = event.key;
    let handled = true;
    if (key === 'ArrowLeft') {
      /* 只有横向真的能移动时才平移；竖向长图放大后左右键仍可翻页 */
      if (panLimits().x > 1) panBy(64, 0);
      else goTo(-1);
    } else if (key === 'ArrowRight') {
      if (panLimits().x > 1) panBy(-64, 0);
      else goTo(1);
    } else if (key === 'ArrowUp') {
      if (panLimits().y > 1) panBy(0, 64);
      else handled = false;
    } else if (key === 'ArrowDown') {
      if (panLimits().y > 1) panBy(0, -64);
      else handled = false;
    } else if (key === '+' || key === '=') {
      zoomIn();
    } else if (key === '-' || key === '_') {
      zoomOut();
    } else if (key === '0') {
      resetZoom();
    } else {
      handled = false;
    }
    if (handled) event.preventDefault();
  });

  window.addEventListener('resize', () => {
    if (lightbox.open) resetZoom();
  }, { passive: true });

  /* 图片加载后重新约束平移范围；例如从缩略图切到全图、或转屏 */
  lbImg.addEventListener('load', () => {
    if (lightbox.open) clampPan();
  });
})();
