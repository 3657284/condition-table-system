  /* 主题预置：在首屏绘制前恢复上次选择，避免闪白 */
  (function () {
    try {
      var mode = 'auto', accent = 'blue';
      try {
        mode = localStorage.getItem('ct.theme') || 'auto';
        accent = localStorage.getItem('ct.accent') || 'blue';
      } catch (e) {}
      var root = document.documentElement;
      var dark = mode === 'dark' || (mode === 'auto' &&
        window.matchMedia('(prefers-color-scheme: dark)').matches);
      root.setAttribute('data-theme', dark ? 'dark' : 'light');
      root.setAttribute('data-theme-mode', mode);
      root.setAttribute('data-accent', accent);
    } catch (e) {}
  })();
