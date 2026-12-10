  /* 主题切换：外观模式 + 主题色，选择写入 localStorage */
  (function () {
    var root = document.documentElement;
    var pop = document.getElementById('theme-pop');
    var btn = document.getElementById('theme-btn');
    var menu = document.getElementById('theme-menu');
    if (!pop || !btn || !menu) return;

    var modeButtons = Array.prototype.slice.call(menu.querySelectorAll('[data-theme-mode]'));
    var swatches = Array.prototype.slice.call(menu.querySelectorAll('[data-accent]'));
    var media = window.matchMedia('(prefers-color-scheme: dark)');
    var lastFocus = null;

    function store(key, value) {
      try { localStorage.setItem(key, value); } catch (e) {}
    }
    function mode() { return root.getAttribute('data-theme-mode') || 'auto'; }
    function resolve(modeName) {
      if (modeName === 'auto') return media.matches ? 'dark' : 'light';
      return modeName === 'dark' ? 'dark' : 'light';
    }
    function paint() {
      var name = mode();
      root.setAttribute('data-theme', resolve(name));
      modeButtons.forEach(function (b) {
        b.setAttribute('aria-checked', b.getAttribute('data-theme-mode') === name ? 'true' : 'false');
      });
      var accent = root.getAttribute('data-accent') || 'blue';
      swatches.forEach(function (s) {
        s.setAttribute('aria-checked', s.getAttribute('data-accent') === accent ? 'true' : 'false');
      });
    }
    var animTimer = null;
    function animateSwitch() {
      var reduce = window.matchMedia &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (reduce) return;
      root.classList.add('theme-anim');
      clearTimeout(animTimer);
      animTimer = setTimeout(function () { root.classList.remove('theme-anim'); }, 340);
    }
    function setMode(name) {
      animateSwitch();
      root.setAttribute('data-theme-mode', name);
      store('ct.theme', name);
      paint();
    }
    function setAccent(name) {
      animateSwitch();
      root.setAttribute('data-accent', name);
      store('ct.accent', name);
      paint();
    }

    modeButtons.forEach(function (b) {
      b.addEventListener('click', function () { setMode(b.getAttribute('data-theme-mode')); });
    });
    swatches.forEach(function (s) {
      s.addEventListener('click', function () { setAccent(s.getAttribute('data-accent')); });
    });

    function onSystemChange() { if (mode() === 'auto') paint(); }
    if (media.addEventListener) media.addEventListener('change', onSystemChange);
    else if (media.addListener) media.addListener(onSystemChange);

    function open() {
      lastFocus = document.activeElement;
      menu.hidden = false;
      btn.setAttribute('aria-expanded', 'true');
      var checked = menu.querySelector('[aria-checked="true"]') || modeButtons[0];
      if (checked) checked.focus();
    }
    function close(restoreFocus) {
      menu.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
      if (restoreFocus !== false && lastFocus && lastFocus.focus) lastFocus.focus();
    }
    btn.addEventListener('click', function (event) {
      event.stopPropagation();
      if (menu.hidden) open(); else close();
    });
    menu.addEventListener('click', function (event) { event.stopPropagation(); });
    document.addEventListener('click', function () { if (!menu.hidden) close(false); });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && !menu.hidden) close();
    });

    paint();
  })();
