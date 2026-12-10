/* 条件表生成器 · 界面层 */
(function () {
  'use strict';

  var CT = window.CT;
  var state = {
    templateBuffer: null, templateName: '',
    balanceBuffer: null, balanceName: '',
    fluidBuffer: null, fluidName: '',
    selectedSheet: null,
    blocked: false,
    parsed: null, template: null, fluid: null, mapping: null,
    lastBlob: null, lastFilename: '',
    mappingFilter: 'all', mappingQuery: '',
    checkFilter: 'all', checkQuery: '',
    lastCheckResult: null
  };

  var FACTOR_LABELS = {
    flow: ['流量', '仅流量按目标单位换算后缩放；温度与压力直接取原值']
  };
  var FACTOR_DEFAULTS = {
    flow: ['0.1', '1.1']
  };
  var CARDS = {
    template: { card: 'card-template', input: 'template-file', name: 'template-name', sub: 'template-sub', idle: '点击或拖入文件' },
    balance: { card: 'card-balance', input: 'balance-file', name: 'balance-name', sub: 'balance-sub', idle: '点击或拖入文件' },
    fluid: { card: 'card-fluid', input: 'fluid-file', name: 'fluid-name', sub: 'fluid-sub', idle: '可选，不选则不补设计温压' }
  };

  function $(id) { return document.getElementById(id); }

  function esc(text) {
    return String(text === null || text === undefined ? '' : text)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function setStatus(id, kind, text) {
    var box = $(id);
    box.className = 'status' + (kind ? ' ' + kind : '');
    box.textContent = text;
  }

  function fmtSize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / 1024 / 1024).toFixed(2) + ' MB';
  }

  function updateStepper(activeStep) {
    var items = document.querySelectorAll('#stepper .stepper-item');
    items.forEach(function (el) {
      var n = Number(el.getAttribute('data-step'));
      el.classList.toggle('is-active', n === activeStep);
      el.classList.toggle('is-done', n < activeStep);
    });
  }

  function updateAnalyseButtonState() {
    var btn = $('analyse');
    if (state.templateBuffer && state.balanceBuffer) {
      btn.classList.add('primary');
    } else {
      btn.classList.remove('primary');
    }
  }

  function hasInvalidFactor() {
    return !!document.querySelector('#factor-body input.is-invalid');
  }

  function updateGenerateButtonState() {
    var btn = $('generate');
    if (!state.parsed || !state.template || state.blocked || hasInvalidFactor()) {
      btn.disabled = true;
    } else {
      btn.disabled = false;
    }
  }

  function readFile(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(reader.result); };
      reader.onerror = function () { reject(new Error('读取文件失败：' + file.name)); };
      reader.readAsArrayBuffer(file);
    });
  }

  function loadWorkbook(buffer) {
    var book = new ExcelJS.Workbook();
    return book.xlsx.load(buffer).then(function () { return book; });
  }

  function resetDownstream() {
    ['summary', 'issues', 'settings', 'result', 'check'].forEach(function (id) { $(id).hidden = true; });
    state.blocked = false;
    state.parsed = null;
    state.template = null;
    state.fluid = null;
    state.mapping = null;
    $('generate').disabled = true;
    $('redownload-btn').hidden = true;
    state.lastBlob = null;
    state.lastFilename = '';
    setStatus('generate-status', '', '');
    updateStepper(1);
  }

  function renderSheetSelector(template) {
    var field = $('template-sheet-field');
    var select = $('template-sheet');
    var list = (template && template.available_sheets) || [];
    select.replaceChildren();
    if (list.length <= 1) {
      field.hidden = true;
      return;
    }
    list.forEach(function (item) {
      var opt = document.createElement('option');
      opt.value = item.name;
      opt.textContent = item.name + '（' + item.label + '）';
      select.appendChild(opt);
    });
    select.value = template.sheet.name;
    field.hidden = false;
  }

  function validateFactorRow(tr) {
    var minIn = tr.querySelector('input[data-side="min"]');
    var maxIn = tr.querySelector('input[data-side="max"]');
    if (!minIn || !maxIn) return;
    var vmin = parseFloat(minIn.value);
    var vmax = parseFloat(maxIn.value);
    minIn.classList.toggle('is-invalid', !(vmin > 0 && vmin <= 1));
    maxIn.classList.toggle('is-invalid', !(vmax >= 1 && (isNaN(vmin) || vmax >= vmin)));
    updateGenerateButtonState();
  }

  function renderFactors(factors) {
    var body = $('factor-body');
    body.replaceChildren();
    var hasFactors = !!(factors && factors.length);
    var sec = $('factors-section');
    var note = $('no-factors-note');
    if (sec) sec.hidden = !hasFactors;
    if (note) note.hidden = hasFactors;
    (factors || []).forEach(function (key) {
      var label = FACTOR_LABELS[key] || [key, ''];
      var defaults = FACTOR_DEFAULTS[key] || ['0.9', '1.1'];
      var tr = document.createElement('tr');
      tr.innerHTML = '<td>' + label[0] + '</td>' +
        '<td><input type="number" data-factor="' + key + '" data-side="min" step="0.001" value="' + defaults[0] + '"></td>' +
        '<td><input type="number" data-factor="' + key + '" data-side="max" step="0.001" value="' + defaults[1] + '"></td>' +
        '<td>' + label[1] + '</td>';
      tr.querySelectorAll('input').forEach(function (inp) {
        inp.addEventListener('input', function () { validateFactorRow(tr); });
      });
      body.appendChild(tr);
    });
    updateGenerateButtonState();
  }

  function renderPressureUnits(options) {
    var select = $('pressure-unit');
    select.replaceChildren();
    options.forEach(function (option) {
      var item = document.createElement('option');
      item.value = option;
      item.textContent = option;
      select.appendChild(item);
    });
    if (options.length) select.value = options[0];
  }

  function classifyMappingItem(item) {
    if (item.error) return 'err';
    if (item.skipped) return 'skip';
    if (item.matched) return 'ok';
    return 'err';
  }

  function renderMapping(mapping) {
    var body = $('mapping-body');
    body.replaceChildren();
    var rows = mapping.rows || [];
    var counts = { all: rows.length, ok: 0, skip: 0, err: 0 };
    rows.forEach(function (item) {
      counts[classifyMappingItem(item)]++;
    });
    $('mf-all').textContent = counts.all;
    $('mf-ok').textContent = counts.ok;
    $('mf-skip').textContent = counts.skip;
    $('mf-err').textContent = counts.err;

    var q = (state.mappingQuery || '').trim().toLowerCase();
    var filter = state.mappingFilter || 'all';
    var visible = rows.filter(function (item) {
      var kind = classifyMappingItem(item);
      if (filter !== 'all' && kind !== filter) return false;
      if (!q) return true;
      var hay = [item.row, item.instrument_tag, item.stream_id, item.error, item.reason, item.stream && item.stream.description].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });

    if (!visible.length) {
      var empty = document.createElement('tr');
      empty.className = 'empty-row';
      empty.innerHTML = '<td colspan="4">没有符合筛选条件的记录</td>';
      body.appendChild(empty);
      return;
    }

    visible.forEach(function (item) {
      var tr = document.createElement('tr');
      var status, cls;
      if (item.error) { status = item.error; cls = 'tag-err'; }
      else if (item.skipped) { status = item.reason; cls = 'tag-skip'; }
      else if (item.matched) {
        status = '已关联 · ' + (item.stream.description || '无描述') + ' · ' + (item.stream.phase || '相态未填');
        cls = 'tag-ok';
      } else { status = '未关联'; cls = 'tag-err'; }
      tr.innerHTML = '<td>' + esc(item.row) + '</td><td>' + esc(item.instrument_tag) + '</td><td>' +
        esc(item.stream_id || '—') + '</td><td class="' + cls + '"><span class="status-pill">' + esc(status) + '</span></td>';
      body.appendChild(tr);
    });
  }

  function renderCheck(result) {
    state.lastCheckResult = result;
    var body = $('check-body');
    body.replaceChildren();
    var rows = result.logRows || [];
    var warnCount = 0;
    var okCount = 0;
    rows.forEach(function (row) {
      if (row.status.indexOf('存在') === 0) warnCount++;
      else okCount++;
    });
    $('cf-all').textContent = rows.length;
    $('cf-warn').textContent = warnCount;
    $('cf-ok').textContent = okCount;

    var q = (state.checkQuery || '').trim().toLowerCase();
    var filter = state.checkFilter || 'all';
    var visible = rows.filter(function (row) {
      var isWarn = row.status.indexOf('存在') === 0;
      if (filter === 'warn' && !isWarn) return false;
      if (filter === 'ok' && isWarn) return false;
      if (!q) return true;
      var hay = [row.instrument_tag, row.stream_id, row.status, (row.warnings || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });

    if (!visible.length) {
      var empty = document.createElement('tr');
      empty.className = 'empty-row';
      empty.innerHTML = '<td colspan="4">没有符合筛选条件的校验行</td>';
      body.appendChild(empty);
    } else {
      visible.forEach(function (row) {
        var tr = document.createElement('tr');
        var cls = row.status.indexOf('存在') === 0 ? 'tag-skip' : 'tag-ok';
        var warnings = row.warnings.length ? row.warnings.join('；') : '—';
        tr.innerHTML = '<td>' + esc(row.instrument_tag) + '</td><td>' + esc(row.stream_id) + '</td>' +
          '<td class="' + cls + '"><span class="status-pill">' + esc(row.status) + '</span></td>' +
          '<td title="' + esc(warnings) + '">' + esc(warnings) + '</td>';
        body.appendChild(tr);
      });
    }

    var hints = ['工作表「' + result.meta.sheet + '」', '共 ' + result.logRows.length + ' 行', result.skipped.length + ' 行跳过'];
    var manualCount = (result.meta.manual_columns || []).length;
    if (manualCount) hints.push('模板固定人工列 ' + manualCount + ' 项');
    if (result.meta.fluid_rows) {
      hints.push('设计温压 匹配 ' + result.meta.design_matched + ' / 多义 ' + result.meta.design_ambiguous + ' / 无匹配 ' + result.meta.design_unmatched);
      hints.push('流体表 ' + result.meta.fluid_rows + ' 行');
    } else {
      hints.push('未提供流体一览表');
    }
    $('check-hint').textContent = hints.join(' · ');
    $('check').hidden = false;
  }

  function renderIssues(lines) {
    var box = $('issue-list');
    box.replaceChildren();
    var onlyClean = lines.length === 1 && lines[0].indexOf('未发现格式问题') >= 0;
    lines.forEach(function (text) {
      var li = document.createElement('li');
      var badge = '提示';
      var body = text;
      if (text.indexOf('阻断：') === 0) {
        li.className = 'is-block';
        badge = '阻断';
        body = text.slice(3);
      } else if (text.indexOf('提示：') === 0) {
        li.className = 'is-warn';
        badge = '提示';
        body = text.slice(3);
      } else if (text.indexOf('重复物流号') === 0) {
        li.className = 'is-warn';
        badge = '重复';
      }
      li.innerHTML = '<span class="issue-tag">' + esc(badge) + '</span><span>' + esc(body) + '</span>';
      box.appendChild(li);
    });
    $('issues').hidden = onlyClean;
  }

  function triggerDownload(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  async function analyse() {
    if (!state.templateBuffer || !state.balanceBuffer) {
      setStatus('status', 'warn', '请先选择条件表模板和物料平衡表。');
      return;
    }
    var btn = $('analyse');
    btn.disabled = true;
    btn.classList.add('is-loading');
    setStatus('status', '', '正在识别文件结构与物流映射…');
    var t0 = performance.now();
    try {
      var parsed = CT.parseMaterialBalance(state.balanceBuffer);
      var contract = CT.validateBalanceContract(parsed);

      var book = await loadWorkbook(state.templateBuffer);
      var kindChoice = $('template-kind').value || null;
      var sheetChoice = state.selectedSheet || null;
      var template = CT.T.parseTemplate(book, kindChoice, sheetChoice);
      var mapping = CT.T.buildTemplateRows(template, parsed);

      var fluid = null;
      var fluidError = '';
      if (state.fluidBuffer) {
        try {
          fluid = CT.F.readFluidTable(state.fluidBuffer);
        } catch (fe) {
          fluidError = fe.message;
        }
      }

      state.parsed = parsed;
      state.template = template;
      state.selectedSheet = template.sheet.name;
      state.mapping = mapping;
      state.fluid = fluid;
      state.mappingFilter = 'all';
      state.mappingQuery = '';
      $('mapping-search').value = '';
      document.querySelectorAll('#mapping-filters .pill-btn').forEach(function (b) {
        b.classList.toggle('is-active', b.getAttribute('data-filter') === 'all');
      });

      renderSheetSelector(template);

      var ms = Math.round(performance.now() - t0);
      $('summary').hidden = false;
      $('s-balance').textContent = state.balanceName + ' · ' + fmtSize(state.balanceBuffer.byteLength);
      $('s-sheets').textContent = parsed.sheets.join('、') || '—';
      $('s-streams').textContent = parsed.streams.length + ' 列物流（去重 ' + Object.keys(parsed.unique_streams).length + '）';
      $('s-template').textContent = state.templateName + '（工作表「' + template.sheet.name + '」，表头第 ' + template.header_row + ' 行）';
      $('s-kind').textContent = template.display_name + (kindChoice ? '（手动指定）' : '（自动识别）');
      $('s-pressure-src').textContent = CT.T.distinctPressureUnits(parsed).join('、') || '未标注';
      $('s-fluid').textContent = fluid
        ? (state.fluidName + '（工作表「' + fluid.sheet + '」，' + fluid.entries.length + ' 行有效数据）')
        : (fluidError ? (state.fluidName + '（校验失败）') : '未选择');
      $('s-build-hint').textContent = '识别耗时 ' + ms + ' ms';

      renderMapping(mapping);

      var issues = [];
      contract.forEach(function (e) { issues.push('阻断：' + e); });
      parsed.duplicates.forEach(function (d) {
        issues.push('重复物流号 ' + d.stream_id + '：' + d.occurrences.map(function (o) { return o.sheet + '!' + o.cell; }).join('、'));
      });
      mapping.errors.forEach(function (e) { issues.push('阻断：' + e); });
      if (fluidError) issues.push('阻断：' + fluidError);
      if (template.unsupported_sheets && template.unsupported_sheets.length) {
        issues.push('提示：工作簿中已自动跳过暂不支持的条件表工作表：' + template.unsupported_sheets.map(function (u) {
          return '「' + u.name + '」';
        }).join('、') + '。');
      }
      parsed.warnings.forEach(function (w) { issues.push('提示：' + w); });
      if (!issues.length) issues.push('未发现格式问题。');
      renderIssues(issues);

      renderPressureUnits(CT.T.pressureUnitOptions(template));
      renderFactors(template.factors);
      $('settings').hidden = false;

      var blocked = !!(contract.length || mapping.errors.length || parsed.duplicates.length || fluidError);
      state.blocked = blocked;
      updateGenerateButtonState();
      setStatus('status', blocked ? 'error' : 'ok', blocked
        ? '存在阻断项，已禁止生成。请先处理下方“格式检查”中的阻断提示。'
        : '识别完成，可核对参数并点击“生成并下载”。');
      $('result').hidden = true;
      $('check').hidden = true;
      setStatus('generate-status', '', '');
      updateStepper(blocked ? 2 : 3);
    } catch (e) {
      $('summary').hidden = true;
      $('settings').hidden = true;
      state.blocked = true;
      updateGenerateButtonState();
      setStatus('status', 'error', e.message);
      updateStepper(1);
    } finally {
      btn.disabled = false;
      btn.classList.remove('is-loading');
    }
  }

  function readConfig() {
    var factors = {};
    document.querySelectorAll('#factor-body input[data-factor]').forEach(function (input) {
      var key = input.getAttribute('data-factor');
      if (!factors[key]) factors[key] = {};
      factors[key][input.getAttribute('data-side')] = input.value;
    });
    return {
      units: { pressure: $('pressure-unit').value },
      atmospheric_pressure_kpa: $('atm').value,
      factors: factors
    };
  }

  async function generate() {
    if (!state.parsed || !state.template) { setStatus('generate-status', 'warn', '请先完成识别。'); return; }
    if (hasInvalidFactor()) { setStatus('generate-status', 'error', '工况缩放系数不合法，请确保 0 < Kmin ≤ 1 ≤ Kmax。'); return; }
    var button = $('generate');
    button.disabled = true;
    button.classList.add('is-loading');
    setStatus('generate-status', '', '正在写入工作簿并生成校验表…');
    var t0 = performance.now();
    try {
      var result = await CT.G.generate(state.balanceBuffer, state.templateBuffer, readConfig(), {
        templateKind: $('template-kind').value || null,
        sheetName: state.template.sheet.name,
        fluidBuffer: state.fluidBuffer,
        fluidName: state.fluidName
      });
      var ms = Math.round(performance.now() - t0);
      var blob = new Blob([result.buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      var base = (state.templateName || '条件表').replace(/\.xlsx$/i, '');
      var stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      var multiSheet = state.template.available_sheets && state.template.available_sheets.length > 1;
      var name = base + (multiSheet ? '_' + result.meta.sheet : '') + '_已生成_' + stamp + '.xlsx';
      state.lastBlob = blob;
      state.lastFilename = name;
      triggerDownload(blob, name);

      $('result').hidden = false;
      $('redownload-btn').hidden = false;
      $('result-name').textContent = name;
      $('r-rows').textContent = result.logRows.length;
      $('r-size').textContent = fmtSize(blob.size);
      $('r-time').textContent = ms + ' ms';
      $('r-warn').textContent = result.warnings.length;
      var warnCard = $('r-warn-card');
      warnCard.classList.toggle('is-warn', result.warnings.length > 0);
      warnCard.classList.toggle('is-ok', result.warnings.length === 0);

      var detail = ['工作表「' + result.meta.sheet + '」', '跳过 ' + result.skipped.length + ' 行'];
      detail.push(result.meta.fluid_rows
        ? ('设计温压：匹配 ' + result.meta.design_matched + ' 行，多义 ' + result.meta.design_ambiguous + ' 行，无匹配 ' + result.meta.design_unmatched + ' 行')
        : '设计温压：未提供流体一览表');
      detail.push('压力目标单位：' + result.meta.pressure_unit);
      $('r-detail').textContent = detail.join('　|　');

      state.checkFilter = 'all';
      state.checkQuery = '';
      $('check-search').value = '';
      document.querySelectorAll('#check-filters .pill-btn').forEach(function (b) {
        b.classList.toggle('is-active', b.getAttribute('data-filter') === 'all');
      });
      renderCheck(result);
      setStatus('generate-status', 'ok', '已生成并开始下载。');
      updateStepper(4);
    } catch (e) {
      setStatus('generate-status', 'error', e.message);
    } finally {
      button.classList.remove('is-loading');
      updateGenerateButtonState();
    }
  }

  function clearCard(key) {
    var cfg = CARDS[key];
    state[key + 'Buffer'] = null;
    state[key + 'Name'] = '';
    if (key === 'template') {
      state.selectedSheet = null;
      $('template-sheet-field').hidden = true;
      $('template-sheet').replaceChildren();
    }
    $(cfg.input).value = '';
    $(cfg.name).textContent = '未选择';
    $(cfg.sub).textContent = cfg.idle;
    $(cfg.card).classList.remove('is-ready');
    updateAnalyseButtonState();
    resetDownstream();
    setStatus('status', '', '');
  }

  function bindCard(key) {
    var cfg = CARDS[key];
    var card = $(cfg.card);
    var input = $(cfg.input);
    var busy = false;

    async function accept(file) {
      if (!file || busy) return;
      busy = true;
      try {
        state[key + 'Buffer'] = await readFile(file);
        state[key + 'Name'] = file.name;
        if (key === 'template') {
          state.selectedSheet = null;
          $('template-sheet-field').hidden = true;
          $('template-sheet').replaceChildren();
        }
        $(cfg.name).textContent = file.name;
        $(cfg.sub).textContent = fmtSize(file.size) + ' · 已就绪';
        card.classList.add('is-ready');
        updateAnalyseButtonState();
        resetDownstream();
        if (state.templateBuffer && state.balanceBuffer) {
          setStatus('status', 'ok', '必选文件已就绪，点击“读取并识别”开始解析。');
        } else {
          setStatus('status', '', '已选择文件，请继续补齐其余必选文件。');
        }
      } catch (e) {
        setStatus('status', 'error', e.message);
      } finally {
        busy = false;
      }
    }

    input.addEventListener('change', function (event) {
      var file = event.target.files[0];
      accept(file);
    });

    var clearBtn = card.querySelector('[data-clear="' + key + '"]');
    if (clearBtn) {
      clearBtn.addEventListener('click', function (event) {
        event.preventDefault();
        event.stopPropagation();
        clearCard(key);
      });
    }

    ['dragenter', 'dragover'].forEach(function (type) {
      card.addEventListener(type, function (event) {
        event.preventDefault();
        card.classList.add('is-drag');
      });
    });
    ['dragleave', 'dragend', 'drop'].forEach(function (type) {
      card.addEventListener(type, function (event) {
        event.preventDefault();
        card.classList.remove('is-drag');
      });
    });
    card.addEventListener('drop', function (event) {
      var files = event.dataTransfer && event.dataTransfer.files;
      if (files && files.length) accept(files[0]);
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    Object.keys(CARDS).forEach(bindCard);
    $('analyse').addEventListener('click', analyse);
    $('generate').addEventListener('click', generate);
    $('template-kind').addEventListener('change', function () {
      state.selectedSheet = null;
      if (state.templateBuffer && state.balanceBuffer) analyse();
    });
    $('template-sheet').addEventListener('change', function () {
      state.selectedSheet = $('template-sheet').value || null;
      $('template-kind').value = '';
      if (state.templateBuffer && state.balanceBuffer) analyse();
    });
    $('build').textContent = CT.BUILD_ID;

    $('redownload-btn').addEventListener('click', function () {
      if (state.lastBlob && state.lastFilename) {
        triggerDownload(state.lastBlob, state.lastFilename);
      }
    });

    $('reset-factors').addEventListener('click', function () {
      if (state.template && state.template.factors) {
        renderFactors(state.template.factors);
      }
    });

    // 映射表筛选与搜索
    $('mapping-filters').addEventListener('click', function (e) {
      var btn = e.target.closest('.pill-btn');
      if (!btn || !state.mapping) return;
      state.mappingFilter = btn.getAttribute('data-filter');
      document.querySelectorAll('#mapping-filters .pill-btn').forEach(function (b) {
        b.classList.toggle('is-active', b === btn);
      });
      renderMapping(state.mapping);
    });
    $('mapping-search').addEventListener('input', function (e) {
      if (!state.mapping) return;
      state.mappingQuery = e.target.value;
      renderMapping(state.mapping);
    });

    // 校验表筛选与搜索
    $('check-filters').addEventListener('click', function (e) {
      var btn = e.target.closest('.pill-btn');
      if (!btn || !state.lastCheckResult) return;
      state.checkFilter = btn.getAttribute('data-filter');
      document.querySelectorAll('#check-filters .pill-btn').forEach(function (b) {
        b.classList.toggle('is-active', b === btn);
      });
      renderCheck(state.lastCheckResult);
    });
    $('check-search').addEventListener('input', function (e) {
      if (!state.lastCheckResult) return;
      state.checkQuery = e.target.value;
      renderCheck(state.lastCheckResult);
    });

    var help = $('help');
    $('help-open').addEventListener('click', function () { help.showModal(); });
    $('help-close').addEventListener('click', function () { help.close(); });
    help.addEventListener('click', function (event) {
      if (event.target === help) help.close();
    });
  });
})();
