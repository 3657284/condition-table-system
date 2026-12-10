/*!
 * fluid.js — 流体一览表表头锚点校验、压力单位识别、精确格式解析与设计温压反查
 * 命名空间 window.CT.F
 */
window.CT = window.CT || {};
(function (CT) {
  'use strict';

  var F = {};
  var norm = CT.norm;
  var cellText = CT.cellText;

  var FLUID_SHEET_HINT = '管道材料';
  var FLUID_COLUMNS = {
    media: 0, name: 3, work_temperature: 25, work_pressure: 28,
    design_temperature: 31, design_pressure: 34, grade: 64
  };

  var FLUID_HEADER_ANCHORS = {
    media: { label: '介质代号', keywords: ['介质代号', '流体代号', '介质简称', 'fluidcode', 'mediacode'] },
    work_temperature: { label: '工作温度', keywords: ['工作温度', '操作温度', 'operatingtemp', 'workingtemp'] },
    work_pressure: { label: '工作压力', keywords: ['工作压力', '操作压力', '工作表压', 'operatingpress', 'workingpress'] },
    design_temperature: { label: '设计温度', keywords: ['设计温度', 'designtemp'] },
    design_pressure: { label: '设计压力', keywords: ['设计压力', '设计表压', 'designpress'] },
    grade: { label: '管道等级', keywords: ['管道等级', '管材等级', '材料等级', 'pipingclass', 'lineclass'] }
  };

  var FLUID_TEXT_NUMBERS = { '常温': 25, '常压': 0, 'fv': -0.1, '全真空': -0.1 };
  var FLUID_TEMPERATURE_TOLERANCE = 5;
  var FLUID_PRESSURE_TOLERANCE = 0.05;

  // 流体一览表常见压力单位（未注明 a/g 的 MPa/kPa/bar 在流体一览表表压语境下按表压处理）
  var FLUID_PRESSURE_UNITS = {
    'mpag': ['gauge', 1000], 'mpa(g)': ['gauge', 1000], 'mpa': ['gauge', 1000],
    'kpag': ['gauge', 1], 'kpa(g)': ['gauge', 1], 'kpa': ['gauge', 1],
    'barg': ['gauge', 100], 'bar(g)': ['gauge', 100], 'bar': ['gauge', 100],
    'mpaa': ['absolute', 1000], 'mpa(a)': ['absolute', 1000],
    'kpaa': ['absolute', 1], 'kpa(a)': ['absolute', 1],
    'bara': ['absolute', 100], 'bar(a)': ['absolute', 100]
  };

  function detectPressureUnitFromText(text) {
    var raw = String(text || '').trim();
    if (!raw) return null;
    var key = norm(raw);
    if (key in FLUID_PRESSURE_UNITS) return raw;
    // 从表头或括号内提取单位，如 "设计压力(kPaG)"、"工作压力 MPa(g)"
    var m = /(mpa\s*\(?[ga]\)?|kpa\s*\(?[ga]\)?|bar\s*\(?[ga]\)?|mpa|kpa|bar)/i.exec(raw);
    if (m) {
      var k2 = norm(m[1]);
      if (k2 in FLUID_PRESSURE_UNITS) return m[1].trim();
    }
    return null;
  }

  function pressureToMpag(value, unit, atm, isVacuum) {
    if (value === null || value === undefined || !Number.isFinite(value)) return null;
    if (isVacuum) return -0.1;
    var key = norm(unit || 'mpag');
    var info = FLUID_PRESSURE_UNITS[key];
    if (!info) throw new Error('流体一览表压力单位无法识别：' + unit);
    var kpa = value * info[1];
    if (info[0] === 'absolute') {
      var refAtm = (atm && Number.isFinite(atm) && atm > 0) ? atm : 101.325;
      kpa -= refAtm;
    }
    return kpa / 1000;
  }

  /**
   * 解析单个标量词元，支持 FV/全真空/常温/常压、紧跟单位（如 200℃、1.6MPaG）与括号注释。
   * 返回 { value, isVacuum } 或 null。
   */
  function parseScalarToken(token) {
    var trimmed = String(token || '').trim();
    if (!trimmed) return null;
    var key = norm(trimmed);
    if (key === 'fv' || key === '全真空') return { value: -0.1, isVacuum: true };
    if (key in FLUID_TEXT_NUMBERS) return { value: FLUID_TEXT_NUMBERS[key], isVacuum: false };

    // 剥离尾部括号说明与常见温压单位（如 "200℃"、"1.6MPaG"、"1.6(表压)"）
    var cleaned = trimmed
      .replace(/[（(][^）)]*[）)]\s*$/g, '')
      .replace(/\s*(?:℃|°c|°f|mpa\(?[ga]?\)?|kpa\(?[ga]?\)?|bar\(?[ga]?\)?|pa\(?[ga]?\)?)\s*$/i, '')
      .trim();
    if (!cleaned) return null;
    var cKey = norm(cleaned);
    if (cKey === 'fv' || cKey === '全真空') return { value: -0.1, isVacuum: true };
    if (cKey in FLUID_TEXT_NUMBERS) return { value: FLUID_TEXT_NUMBERS[cKey], isVacuum: false };
    var m = /^[-+]?\d+(?:\.\d+)?$/.exec(cleaned);
    return m ? { value: Number(m[0]), isVacuum: false } : null;
  }

  function parseRangeTokens(text) {
    // 支持 ~ / — / － / 至 / ～ / 斜杠 /（如 FV/1.6、-0.1/1.6、-20/200、-20~200℃）
    var span = /^([^\s~—－至～/]+?)\s*(?:~|—|－|至|～|\/)\s*([^\s~—－至～/]+)$/.exec(text);
    if (!span) {
      span = /^([-+]?\d+(?:\.\d+)?(?:\s*(?:℃|°c|mpa\(?[ga]?\)?|kpa\(?[ga]?\)?|bar\(?[ga]?\)?))?)\s*-\s*([-+]?\d+(?:\.\d+)?(?:\s*(?:℃|°c|mpa\(?[ga]?\)?|kpa\(?[ga]?\)?|bar\(?[ga]?\)?))?)$/i.exec(text);
    }
    if (!span) return null;
    var first = parseScalarToken(span[1]);
    var second = parseScalarToken(span[2]);
    if (!first || !second) return null;
    return [first, second];
  }

  function fluidNumberRange(value) {
    if (typeof value === 'boolean') return null;
    if (typeof value === 'number') return Number.isFinite(value) ? [value, value] : null;
    var text = String(value === null || value === undefined ? '' : value).trim();
    if (!text) return null;
    var scalar = parseScalarToken(text);
    if (scalar !== null) return [scalar.value, scalar.value];
    var pair = parseRangeTokens(text);
    if (pair) {
      return [Math.min(pair[0].value, pair[1].value), Math.max(pair[0].value, pair[1].value)];
    }
    return null;
  }

  /**
   * 解析压力范围，保留端点是否源自 FV/全真空（用于单位折算时保持 -0.1 MPaG）。
   */
  function fluidPressureRange(value) {
    if (typeof value === 'boolean') return null;
    if (typeof value === 'number') {
      return Number.isFinite(value)
        ? { min: value, max: value, minVacuum: false, maxVacuum: false }
        : null;
    }
    var text = String(value === null || value === undefined ? '' : value).trim();
    if (!text) return null;
    var scalar = parseScalarToken(text);
    if (scalar !== null) {
      return { min: scalar.value, max: scalar.value, minVacuum: scalar.isVacuum, maxVacuum: scalar.isVacuum };
    }
    var pair = parseRangeTokens(text);
    if (pair) {
      var low = pair[0].value <= pair[1].value ? pair[0] : pair[1];
      var high = pair[0].value <= pair[1].value ? pair[1] : pair[0];
      return { min: low.value, max: high.value, minVacuum: low.isVacuum, maxVacuum: high.isVacuum };
    }
    return null;
  }

  /**
   * 解析设计温度或设计压力，支持单值（如 1.6、常温、1.6MPaG）与范围值（如 -0.1~1.6、FV/1.6、-20/200、-20~200℃）。
   * 返回 { min, max, value, isRange, minVacuum, maxVacuum, note }。
   */
  function fluidDesignValue(value) {
    var empty = { min: null, max: null, value: null, isRange: false, minVacuum: false, maxVacuum: false, note: '' };
    if (typeof value === 'boolean') return empty;
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) return empty;
      return { min: value, max: value, value: value, isRange: false, minVacuum: false, maxVacuum: false, note: '' };
    }
    var text = String(value === null || value === undefined ? '' : value).trim();
    if (!text) return empty;

    var scalar = parseScalarToken(text);
    if (scalar !== null) {
      var plainNum = /^[-+]?\d+(?:\.\d+)?$/.test(text);
      return {
        min: scalar.value, max: scalar.value, value: scalar.value,
        isRange: false, minVacuum: scalar.isVacuum, maxVacuum: scalar.isVacuum,
        note: plainNum ? '' : '原值“' + text + '”'
      };
    }

    var pair = parseRangeTokens(text);
    if (pair) {
      var low = pair[0].value <= pair[1].value ? pair[0] : pair[1];
      var high = pair[0].value <= pair[1].value ? pair[1] : pair[0];
      return {
        min: low.value, max: high.value, value: high.value,
        isRange: low.value !== high.value,
        minVacuum: low.isVacuum, maxVacuum: high.isVacuum,
        note: '原值“' + text + '”'
      };
    }

    return empty;
  }

  /**
   * 在前 25 行扫描流体一览表表头锚点，返回动态列映射、数据起始行及工作/设计压力真实单位；
   * 若关键锚点缺失或压力单位无法识别则抛出明确错误。
   */
  function locateFluidColumns(read, totalRows, totalCols) {
    var maxScanRow = Math.min(totalRows, 25);
    var maxScanCol = Math.min(totalCols, 100);
    var found = {};
    var maxHeaderRow = -1;

    for (var r = 0; r < maxScanRow; r++) {
      for (var c = 0; c < maxScanCol; c++) {
        var raw = read(r, c);
        var text = norm(raw);
        if (!text) continue;
        Object.keys(FLUID_HEADER_ANCHORS).forEach(function (field) {
          if (field in found) return;
          var keywords = FLUID_HEADER_ANCHORS[field].keywords;
          for (var i = 0; i < keywords.length; i++) {
            if (text.indexOf(norm(keywords[i])) >= 0) {
              found[field] = { col: c, row: r, headerText: String(raw || '') };
              if (r > maxHeaderRow) maxHeaderRow = r;
              break;
            }
          }
        });
      }
    }

    var missing = Object.keys(FLUID_HEADER_ANCHORS).filter(function (field) {
      return !(field in found);
    });

    if (missing.length) {
      var missingLabels = missing.map(function (f) { return FLUID_HEADER_ANCHORS[f].label; });
      throw new Error('流体一览表表头锚点校验失败，缺少必需列：' + missingLabels.join('、') +
        '（请确认工作表前 25 行包含标准流体一览表表头）。');
    }

    // 先从表头本身尝试识别压力单位（如 "工作压力(kPaG)"）
    var workPressureUnit = detectPressureUnitFromText(found.work_pressure.headerText);
    var designPressureUnit = detectPressureUnitFromText(found.design_pressure.headerText);

    // 扫描并跳过表头行之后的单位子行（如 ℃ / MPaG / kPaG）与重复表头行
    var dataStartRow = maxHeaderRow + 1;
    while (dataStartRow < totalRows && dataStartRow <= maxHeaderRow + 4) {
      var rawT = cellText(read(dataStartRow, found.work_temperature.col));
      var rawWP = cellText(read(dataStartRow, found.work_pressure.col));
      var rawDP = cellText(read(dataStartRow, found.design_pressure.col));
      var sampleT = norm(rawT);
      var sampleWP = norm(rawWP);
      var sampleDP = norm(rawDP);
      var sampleMedia = norm(read(dataStartRow, found.media.col));
      var isUnitRow = (sampleT.indexOf('℃') >= 0 || sampleT === 'c' || sampleT === '°c' ||
        sampleWP.indexOf('mpa') >= 0 || sampleWP.indexOf('kpa') >= 0 || sampleWP.indexOf('bar') >= 0 ||
        sampleDP.indexOf('mpa') >= 0 || sampleDP.indexOf('kpa') >= 0 || sampleDP.indexOf('bar') >= 0);
      var isRepeatHeader = (sampleMedia.indexOf('介质') >= 0 || sampleMedia.indexOf('代号') >= 0);
      if (isUnitRow || isRepeatHeader) {
        if (isUnitRow) {
          var wpUnit = detectPressureUnitFromText(rawWP);
          var dpUnit = detectPressureUnitFromText(rawDP);
          if (wpUnit) workPressureUnit = wpUnit;
          if (dpUnit) designPressureUnit = dpUnit;
        }
        dataStartRow++;
      } else {
        break;
      }
    }

    return {
      columns: {
        media: found.media.col,
        work_temperature: found.work_temperature.col,
        work_pressure: found.work_pressure.col,
        design_temperature: found.design_temperature.col,
        design_pressure: found.design_pressure.col,
        grade: found.grade.col
      },
      units: {
        work_pressure: workPressureUnit || 'MPaG',
        design_pressure: designPressureUnit || workPressureUnit || 'MPaG'
      },
      headerRow: maxHeaderRow + 1,
      dataStartRow: dataStartRow
    };
  }

  function readFluidTable(buffer) {
    var wb = XLSX.read(new Uint8Array(buffer), { type: 'array', cellNF: true, cellStyles: true });
    var sheetName = wb.SheetNames.find(function (name) { return name.indexOf(FLUID_SHEET_HINT) >= 0; }) || wb.SheetNames[0];
    var ws = wb.Sheets[sheetName];
    if (!ws || !ws['!ref']) throw new Error('流体一览表没有可读取的工作表。');
    var range = XLSX.utils.decode_range(ws['!ref']);
    var totalRows = range.e.r + 1;
    var totalCols = range.e.c + 1;

    var anchors = {};
    (ws['!merges'] || []).forEach(function (m) {
      for (var r = m.s.r; r <= m.e.r; r++) {
        for (var c = m.s.c; c <= m.e.c; c++) {
          if (r !== m.s.r || c !== m.s.c) anchors[r + ',' + c] = [m.s.r, m.s.c];
        }
      }
    });

    function read(row, column) {
      var anchor = anchors[row + ',' + column] || [row, column];
      var cell = ws[XLSX.utils.encode_cell({ r: anchor[0], c: anchor[1] })];
      return cell && cell.v !== undefined ? cell.v : null;
    }

    var located = locateFluidColumns(read, totalRows, totalCols);
    var cols = located.columns;
    var workPUnit = located.units.work_pressure;
    var designPUnit = located.units.design_pressure;

    var entries = [];
    for (var row = located.dataStartRow; row < totalRows; row++) {
      var media = cellText(read(row, cols.media)).trim();
      var grade = cellText(read(row, cols.grade)).trim();
      if (!media || !grade) continue;
      if (/^[\d.]+$/.test(media) || /^[\d.]+$/.test(grade)) continue;
      if (media.indexOf('注') >= 0 || media.length > 12) continue;
      var rawWorkP = read(row, cols.work_pressure);
      var rawDesignP = read(row, cols.design_pressure);
      var rowWPUnit = detectPressureUnitFromText(rawWorkP) || workPUnit;
      var rowDPUnit = detectPressureUnitFromText(rawDesignP) || designPUnit;

      var workPRange = fluidPressureRange(rawWorkP);
      var designTemperature = fluidDesignValue(read(row, cols.design_temperature));
      var designPressure = fluidDesignValue(rawDesignP);

      entries.push({
        media: media.toUpperCase(),
        grade: grade.toUpperCase(),
        work_temperature: fluidNumberRange(read(row, cols.work_temperature)),
        work_pressure: workPRange ? [workPRange.min, workPRange.max] : null,
        work_pressure_range: workPRange,
        work_pressure_unit: rowWPUnit,
        design_temperature_min: designTemperature.min,
        design_temperature_max: designTemperature.max,
        design_temperature: designTemperature.value,
        design_temperature_is_range: designTemperature.isRange,
        design_pressure_min: designPressure.min,
        design_pressure_max: designPressure.max,
        design_pressure: designPressure.value,
        design_pressure_is_range: designPressure.isRange,
        design_pressure_min_vacuum: designPressure.minVacuum,
        design_pressure_max_vacuum: designPressure.maxVacuum,
        design_pressure_unit: rowDPUnit,
        temperature_note: designTemperature.note,
        pressure_note: designPressure.note,
        row_number: row + 1
      });
    }
    if (!entries.length) {
      throw new Error('流体一览表工作表「' + sheetName + '」表头锚点已通过，但未读取到有效数据行，请检查介质代号与管道等级列。');
    }
    return {
      entries: entries,
      sheet: sheetName,
      rows: totalRows,
      columns: cols,
      units: located.units,
      headerRow: located.headerRow
    };
  }

  function longestCode(text, codes) {
    // 优先按管线号分段（- / _ 空格 括号）精确匹配，避免 DN200 误命中介质代号 N2
    var tokens = String(text || '').split(/[-\/\s_(),]+/).filter(Boolean);
    var hits = codes.filter(function (code) { return code && tokens.indexOf(code) >= 0; });
    if (!hits.length) {
      hits = codes.filter(function (code) { return code && text.indexOf(code) >= 0; });
    }
    if (!hits.length) return null;
    var longest = Math.max.apply(null, hits.map(function (c) { return c.length; }));
    var best = hits.filter(function (c) { return c.length === longest; });
    if (best.length > 1) return '';
    return best[0];
  }

  function resolvePipelineCodes(pipeline, mediaCodes, gradeCodes) {
    var text = String(pipeline || '').toUpperCase();
    return { media: longestCode(text, mediaCodes), grade: longestCode(text, gradeCodes) };
  }

  function rangeContains(bounds, value, tolerance) {
    if (!bounds) return false;
    return bounds[0] - tolerance <= value && value <= bounds[1] + tolerance;
  }

  function entryWorkPressureMpagBounds(entry, atm) {
    if (!entry.work_pressure_range) return null;
    var r = entry.work_pressure_range;
    var pMin = pressureToMpag(r.min, entry.work_pressure_unit, atm, r.minVacuum);
    var pMax = pressureToMpag(r.max, entry.work_pressure_unit, atm, r.maxVacuum);
    if (pMin === null || pMax === null) return null;
    return [Math.min(pMin, pMax), Math.max(pMin, pMax)];
  }

  function designLookup(pipeline, operatingTemperature, operatingPressureMpag, entries, mediaCodes, gradeCodes, atm) {
    if (!entries.length) return { values: {}, note: '', row: null, status: 'invalid' };
    if (!pipeline) return { values: {}, note: '管线号为空，无法反查', row: null, status: 'invalid' };
    var codes = resolvePipelineCodes(pipeline, mediaCodes, gradeCodes);
    if (codes.media === '' || codes.grade === '') {
      return { values: {}, note: '管线号“' + pipeline + '”中的介质代号或管道等级有多种匹配，未填写', row: null, status: 'ambiguous' };
    }
    if (!codes.media) return { values: {}, note: '管线号“' + pipeline + '”未匹配到流体一览表中的介质代号', row: null, status: 'unmatched' };
    if (!codes.grade) return { values: {}, note: '管线号“' + pipeline + '”未匹配到流体一览表中的管道等级', row: null, status: 'unmatched' };
    if (operatingTemperature === null || operatingTemperature === undefined || operatingPressureMpag === null || operatingPressureMpag === undefined) {
      return { values: {}, note: '操作温压不完整，未反查设计温压', row: null, status: 'invalid' };
    }

    var candidates = entries.filter(function (entry) {
      if (entry.media !== codes.media || entry.grade !== codes.grade) return false;
      var workPMpag = entryWorkPressureMpagBounds(entry, atm);
      return rangeContains(entry.work_temperature, operatingTemperature, FLUID_TEMPERATURE_TOLERANCE) &&
        rangeContains(workPMpag, operatingPressureMpag, FLUID_PRESSURE_TOLERANCE);
    });
    if (!candidates.length) {
      return {
        values: {},
        note: '流体一览表中 ' + codes.media + '/' + codes.grade + ' 没有工作温压与 ' + operatingTemperature +
          '℃ / ' + operatingPressureMpag + ' MPaG 相符的行，未填写',
        row: null, status: 'unmatched'
      };
    }
    if (candidates.length > 1) {
      return {
        values: {},
        note: '流体一览表中 ' + codes.media + '/' + codes.grade + ' 同时匹配多行（第 ' +
          candidates.map(function (e) { return e.row_number; }).join('、') + ' 行），已跳过不填，请人工确认',
        row: null, status: 'ambiguous'
      };
    }

    var entry = candidates[0];
    var dpMinMpag = entry.design_pressure_min !== null
      ? pressureToMpag(entry.design_pressure_min, entry.design_pressure_unit, atm, entry.design_pressure_min_vacuum)
      : null;
    var dpMaxMpag = entry.design_pressure_max !== null
      ? pressureToMpag(entry.design_pressure_max, entry.design_pressure_unit, atm, entry.design_pressure_max_vacuum)
      : null;
    var dtMin = entry.design_temperature_min;
    var dtMax = entry.design_temperature_max;

    // 物理底线拦截：设计温压必须包络当前操作温压（绝不允许填出“设计值低于操作值”的数据）
    var guardErrors = [];
    if (dpMaxMpag !== null && dpMaxMpag < operatingPressureMpag - 1e-6) {
      guardErrors.push('设计压力上限 ' + dpMaxMpag.toFixed(3) + ' MPaG 低于操作表压 ' + operatingPressureMpag.toFixed(3) + ' MPaG');
    }
    if (entry.design_pressure_is_range && dpMinMpag !== null && dpMinMpag > operatingPressureMpag + 1e-6) {
      guardErrors.push('设计压力下限 ' + dpMinMpag.toFixed(3) + ' MPaG 高于操作表压 ' + operatingPressureMpag.toFixed(3) + ' MPaG');
    }
    if (dtMax !== null && dtMax < operatingTemperature - 1e-6) {
      guardErrors.push('设计温度上限 ' + dtMax + ' ℃ 低于操作温度 ' + operatingTemperature.toFixed(2) + ' ℃');
    }
    if (entry.design_temperature_is_range && dtMin !== null && dtMin > operatingTemperature + 1e-6) {
      guardErrors.push('设计温度下限 ' + dtMin + ' ℃ 高于操作温度 ' + operatingTemperature.toFixed(2) + ' ℃');
    }
    if (guardErrors.length) {
      return {
        values: {},
        note: '物理底线拦截（取自流体一览表第 ' + entry.row_number + ' 行）：' + guardErrors.join('；') + '，已拒填，请核对管道等级或流体表。',
        row: entry.row_number,
        status: 'invalid'
      };
    }

    var values = {};
    var notes = [];
    if (dpMaxMpag !== null) {
      values.design_pressure_min = dpMinMpag;
      values.design_pressure_max = dpMaxMpag;
      values.design_pressure_unit = 'MPag';
      if (norm(entry.design_pressure_unit) !== 'mpag' && norm(entry.design_pressure_unit) !== 'mpa(g)' && norm(entry.design_pressure_unit) !== 'mpa') {
        notes.push('设计表压已由 ' + entry.design_pressure_unit + ' 折算为 MPag');
      }
      if (entry.pressure_note) notes.push('设计表压' + entry.pressure_note);
    } else {
      notes.push('该行设计表压无法解析');
    }
    if (dtMax !== null) {
      values.design_temperature_min = dtMin;
      values.design_temperature_max = dtMax;
      if (entry.temperature_note) notes.push('设计温度' + entry.temperature_note);
    } else {
      notes.push('该行设计温度无法解析');
    }
    var suffix = notes.length ? '（' + notes.join('；') + '）' : '';
    return { values: values, note: '取自流体一览表第 ' + entry.row_number + ' 行' + suffix, row: entry.row_number, status: 'matched' };
  }

  F.FLUID_COLUMNS = FLUID_COLUMNS;
  F.FLUID_HEADER_ANCHORS = FLUID_HEADER_ANCHORS;
  F.FLUID_SHEET_HINT = FLUID_SHEET_HINT;
  F.fluidNumberRange = fluidNumberRange;
  F.fluidDesignValue = fluidDesignValue;
  F.locateFluidColumns = locateFluidColumns;
  F.readFluidTable = readFluidTable;
  F.designLookup = designLookup;
  F.resolvePipelineCodes = resolvePipelineCodes;

  CT.F = F;
})(window.CT);
