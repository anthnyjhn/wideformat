// Small progressive enhancements. Everything works without JavaScript.
(function () {
  // Mobile menu
  var toggle = document.querySelector('.menu-toggle');
  if (toggle) toggle.addEventListener('click', function () {
    var bar = document.querySelector('.topbar');
    bar.classList.toggle('open');
    toggle.setAttribute('aria-expanded', bar.classList.contains('open'));
  });

  // Confirm destructive actions
  document.addEventListener('submit', function (e) {
    var msg = e.target.getAttribute('data-confirm');
    if (msg && !window.confirm(msg)) e.preventDefault();
  });

  // Select-all checkboxes + "export selected" links
  document.querySelectorAll('[data-select-all]').forEach(function (box) {
    var group = box.getAttribute('data-select-all');
    var items = document.querySelectorAll('input[data-group="' + group + '"]');
    box.addEventListener('change', function () {
      items.forEach(function (i) { i.checked = box.checked; });
      update(group);
    });
    items.forEach(function (i) { i.addEventListener('change', function () { update(group); }); });
    update(group);
  });
  function update(group) {
    var ids = Array.prototype.slice.call(document.querySelectorAll('input[data-group="' + group + '"]:checked'))
      .map(function (i) { return i.value; });
    document.querySelectorAll('[data-export="' + group + '"]').forEach(function (link) {
      var base = link.getAttribute('data-href');
      link.href = ids.length ? base + '?ids=' + ids.join(',') : base;
      var label = link.querySelector('.lbl');
      if (label) label.textContent = ids.length ? 'Export ' + ids.length + ' selected' : link.getAttribute('data-label');
    });
  }

  // Stepper buttons on scan pages
  document.querySelectorAll('[data-step]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var input = document.getElementById(btn.getAttribute('data-target'));
      var v = parseFloat(input.value || '0') + parseFloat(btn.getAttribute('data-step'));
      input.value = Math.max(0, Math.round(v * 1000) / 1000);
    });
  });

  // Scan session countdown
  var countdown = document.querySelector('[data-expires]');
  if (countdown) {
    var end = parseInt(countdown.getAttribute('data-expires'), 10);
    var tick = function () {
      var s = Math.max(0, Math.round((end - Date.now()) / 1000));
      countdown.textContent = Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2);
      if (s === 0) { window.location.reload(); return; }
      setTimeout(tick, 1000);
    };
    tick();
  }
})();
