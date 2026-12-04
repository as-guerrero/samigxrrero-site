/* homepage: arrows (or a swipe, or the arrow keys) switch between the three videos */
(function () {
  var stage = document.querySelector('.stage');
  if (!stage) return;
  var slides = [].slice.call(stage.querySelectorAll('.slide'));
  var sets = [].slice.call(document.querySelectorAll('.goods-set'));
  var cur = 0;

  function show(n, dir) {
    n = (n + slides.length) % slides.length;
    if (n === cur) return;
    stage.dataset.dir = dir;
    slides.forEach(function (s, i) {
      var on = i === n;
      s.classList.toggle('is-active', on);
      s.classList.toggle('was-active', i === cur);
      if (on) s.removeAttribute('aria-hidden'); else s.setAttribute('aria-hidden', 'true');
      s.dispatchEvent(new CustomEvent('covered', { detail: !on }));
    });
    sets.forEach(function (g, i) { g.hidden = i !== n; g.classList.toggle('is-active', i === n); });
    cur = n;
  }

  // only the first video plays to start with
  slides.forEach(function (s, i) { s.dispatchEvent(new CustomEvent('covered', { detail: i !== 0 })); });

  // open a video from the work menu (index.html#somewhere etc.). A video picked this way stays put:
  // auto-advance stops so people can focus on it (the arrows still work).
  var picked = false;
  function fromHash() {
    var id = decodeURIComponent(location.hash.slice(1));
    if (!id) return;
    var j = slides.findIndex(function (s) { return s.id === id; });
    if (j < 0) return;
    picked = true; clearTimeout(timer);
    delete stage.dataset.auto; show(j, j < cur ? 'back' : 'fwd');
  }
  fromHash();
  addEventListener('hashchange', fromHash);
  // picking the video whose link is already in the address bar fires no hashchange, so check on click too
  document.querySelectorAll('.work-drop a').forEach(function (a) {
    a.addEventListener('click', function () { setTimeout(fromHash, 0); });
  });

  // auto-advance: a slow crossfade to the next video every 8.5 seconds.
  // It waits while the mouse is on a description (someone reading) or a finger is on the videos,
  // while the tab is hidden, and never runs for reduced-motion visitors.
  var DELAY = 8500, timer = null, held = false;
  var calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  function arm() {
    clearTimeout(timer);
    if (calm || held || picked || document.hidden) return;
    timer = setTimeout(function () { stage.dataset.auto = '1'; show(cur + 1, 'fwd'); arm(); }, DELAY);
  }
  function hold(on) { held = on; arm(); }
  stage.querySelectorAll('.vid-below').forEach(function (d) {
    d.addEventListener('mouseenter', function () { hold(true); });
    d.addEventListener('mouseleave', function () { hold(false); });
  });
  document.addEventListener('visibilitychange', arm);
  function manual(n, dir) { delete stage.dataset.auto; show(n, dir); arm(); }

  stage.querySelector('.prev').addEventListener('click', function () { manual(cur - 1, 'back'); });
  stage.querySelector('.next').addEventListener('click', function () { manual(cur + 1, 'fwd'); });
  document.addEventListener('keydown', function (e) {
    if (e.target.closest && e.target.closest('input, textarea')) return;
    if (e.key === 'ArrowLeft') manual(cur - 1, 'back');
    if (e.key === 'ArrowRight') manual(cur + 1, 'fwd');
  });

  // swipe left or right on phones
  var x0 = null, y0 = 0;
  stage.addEventListener('touchstart', function (e) { clearTimeout(timer); x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
  stage.addEventListener('touchend', function (e) {
    if (x0 === null) return;
    var dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
    x0 = null;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) manual(cur + (dx < 0 ? 1 : -1), dx < 0 ? 'fwd' : 'back');
    else arm();
  }, { passive: true });
  arm();
})();
