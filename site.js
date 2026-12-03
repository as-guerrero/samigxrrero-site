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

  // work menu: hover opens it on desktop (CSS); a tap or click toggles it, and it closes on outside tap or Esc
  document.querySelectorAll('.menu-work').forEach(function (w) {
    var btn = w.querySelector('.menu-work-btn');
    // the list hangs from the bottom of the header and runs from the "w" to the screen's right edge
    var hdr = w.closest('header');
    var place = function () {
      var r = w.getBoundingClientRect(), h = hdr ? hdr.getBoundingClientRect() : r;
      w.style.setProperty('--drop-top', Math.round(h.bottom - r.top) + 'px');
      w.style.setProperty('--drop-w', Math.round(document.documentElement.clientWidth - r.left) + 'px');
    };
    place(); addEventListener('resize', place, { passive: true });
    var set = function (on) { w.classList.toggle('open', on); btn.setAttribute('aria-expanded', on ? 'true' : 'false'); };
    btn.addEventListener('click', function (e) { e.stopPropagation(); set(!w.classList.contains('open')); });
    w.querySelectorAll('a').forEach(function (a) { a.addEventListener('click', function () { set(false); }); });
    document.addEventListener('click', function (e) { if (!w.contains(e.target)) set(false); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') set(false); });
  });

  // back to top: appears after scrolling about two screens down
  var top = document.createElement('button');
  top.type = 'button'; top.className = 'to-top'; top.textContent = '↑ back to top';
  top.addEventListener('click', function () { window.scrollTo({ top: 0, behavior: 'smooth' }); });
  document.body.appendChild(top);
  var onScroll = function () { top.classList.toggle('show', window.scrollY > innerHeight * 2); };
  addEventListener('scroll', onScroll, { passive: true }); onScroll();
})();
