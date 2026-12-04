/* shared: tap toggles, homepage background clip, back to top */
(function () {
  var calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // tap to switch (about photo). Mouse hover is handled in CSS.
  document.querySelectorAll('[data-tap]').forEach(function (el) {
    el.addEventListener('click', function () { el.classList.toggle('is-on'); });
  });

  // homepage background clip: phones only autoplay a muted, inline video, so set both
  // as live properties and start it ourselves. If the phone still blocks autoplay
  // (iPhone Low Power Mode), start it on the first tap. The poster shows until then.
  var bg = document.querySelector('.home-bg video');
  if (bg && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    bg.muted = true; bg.defaultMuted = true; bg.playsInline = true;
    var play = function () { var p = bg.play(); if (p && p.catch) p.catch(function () {}); };
    play();
    bg.addEventListener('canplay', play, { once: true });
    var kick = function () {
      play();
      document.removeEventListener('touchstart', kick);
      document.removeEventListener('click', kick);
    };
    document.addEventListener('touchstart', kick, { passive: true });
    document.addEventListener('click', kick);
  }

  // work menu: on a mouse, it opens while "work" or its panel is under the pointer and closes as soon as
  // the pointer leaves (e.g. across to shop/about). On touch, a tap toggles it; tapping anywhere else or Esc closes it.
  var hover = matchMedia('(hover: hover) and (pointer: fine)');
  document.querySelectorAll('.menu-work').forEach(function (w) {
    var btn = w.querySelector('.menu-work-btn');
    var hdr = w.closest('header');
    var place = function () { if (hdr) document.documentElement.style.setProperty('--hdr-b', Math.round(hdr.getBoundingClientRect().bottom) + 'px'); };
    place(); addEventListener('resize', place, { passive: true }); addEventListener('scroll', place, { passive: true });
    var t = null;
    var set = function (on) { clearTimeout(t); if (on) place(); w.classList.toggle('open', on); btn.setAttribute('aria-expanded', on ? 'true' : 'false'); };
    btn.addEventListener('mouseenter', function () { if (hover.matches) set(true); });
    w.addEventListener('mouseenter', function () { clearTimeout(t); });
    w.addEventListener('mouseleave', function (e) {
      if (!hover.matches) return;
      var to = e.relatedTarget;
      // straight across the bar to another link: close now; otherwise a short grace to reach the panel
      if (to && to.closest && to.closest('.menu') && !w.contains(to)) set(false);
      else { clearTimeout(t); t = setTimeout(function () { set(false); }, 220); }
    });
    btn.addEventListener('click', function (e) { e.stopPropagation(); set(hover.matches ? true : !w.classList.contains('open')); });
    w.addEventListener('focusout', function (e) { if (!e.relatedTarget || !w.contains(e.relatedTarget)) set(false); });
    w.querySelectorAll('a').forEach(function (a) { a.addEventListener('click', function () { set(false); }); });
    document.addEventListener('click', function (e) { if (!w.contains(e.target)) set(false); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') set(false); });
  });

  // easter egg: a quiet line that sits just above the top of the page, seen only when someone
  // pulls down past the top (the rubber-band bounce on iPhone and Mac trackpads)
  var egg = document.createElement('p');
  egg.className = 'egg'; egg.setAttribute('aria-hidden', 'true');
  egg.innerHTML = '<em>Indebted to the sublime, embedded in the madness.</em>';
  document.body.insertBefore(egg, document.body.firstChild);

  // back to top: appears after scrolling about two screens down
  var top = document.createElement('button');
  top.type = 'button'; top.className = 'to-top'; top.textContent = '↑ back to top';
  top.addEventListener('click', function () { window.scrollTo({ top: 0, behavior: 'smooth' }); });
  document.body.appendChild(top);
  var onScroll = function () { top.classList.toggle('show', window.scrollY > innerHeight * 2); };
  addEventListener('scroll', onScroll, { passive: true }); onScroll();
})();
