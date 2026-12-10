/*!
 * template.js — 条件表模板解析（支持多工作表合集：流量 / 温度 / 压力 / 控制阀）
 * 命名空间 window.CT.T
 */
window.CT = window.CT || {};
(function (CT) {
  'use strict';

  var T = {};
  var norm = CT.norm;
  var cellText = CT.cellText;
  var colName = CT.colName;
  var TEMPLATE_KINDS = CT.TEMPLATE_KINDS;

  var DEFAULT_PRESSURE_UNIT_OPTIONS = ['kPa(a)', 'MPa(a)', 'bar(a)', 'Pa(a)', 'psi(a)', 'kPa(g)', 'MPa(g)', 'bar(g)', 'psi(g)'];

  /** 取单元格的“缓存值”：公式取 result，富文本拼文本，其余原样。对应 openpyxl 的 data_only=True。 */
  function plainValue(cell) {
    if (!cell) return null;
    var value = cell.value;
    if (value === null || value === undefined) return null;
    if (typeof value !== 'object' || value instanceof Date) return value;
    if (Array.isArray(value.richText)) return value.richText.map(function (t) { return t.text || ''; }).join('');
    if ('result' in value) {
      var result = value.result;
      if (result === undefined || result === null) return null;
      if (typeof result === 'object' && result && 'error' in result) return null;
      return result;
    }
    if ('text' in value) return value.text;
    return null;
  }

  function parseSqref(addr) {
    var text = String(addr || '').trim();
    if (!text) return [];
    return text.split(/\s+/).map(function (part) {
      var halves = part.split(':');
      function decode(token) {
        var m = /^\$?([A-Za-z]+)\$?(\d+)$/.exec(String(token).trim());
        if (!m) return null;
        var col = 0;
        var letters = m[1].toUpperCase();
        for (var i = 0; i < letters.length; i++) col = col * 26 + (letters.charCodeAt(i) - 64);
        return { row: Number(m[2]), col: col };
      }
      var first = decode(halves[0]);
      var second = decode(halves[1] || halves[0]);
      if (!first || !second) return null;
      return {
        minRow: Math.min(first.row, second.row), maxRow: Math.max(first.row, second.row),
        minCol: Math.min(first.col, second.col), maxCol: Math.max(first.col, second.col)
      };
    }).filter(Boolean);
  }

  function resolveDvOptions(sheet, formula) {
    var text = String(formula || '').trim().replace(/^=/, '');
    if (!text) return [];
    if (text.length >= 2 && text[0] === '"' && text[text.length - 1] === '"') {
      var body = text.slice(1, -1);
      var sep = body.indexOf(',') >= 0 ? ',' : ';';
      return body.split(sep).map(function (s) { return s.trim(); }).filter(Boolean);
    }
    var bang = text.lastIndexOf('!');
    var target = sheet;
    var address = text;
    if (bang >= 0) {
      var targetName = text.slice(0, bang).replace(/'/g, '').trim();
      target = sheet.workbook.worksheets.find(function (w) { return w.name === targetName; }) || sheet;
      address = text.slice(bang + 1);
    }
    var values = [];
    parseSqref(address).forEach(function (rg) {
      for (var r = rg.minRow; r <= rg.maxRow; r++) {
        for (var c = rg.minCol; c <= rg.maxCol; c++) {
          var v = cellText(plainValue(target.getCell(r, c)));
          if (v && values.indexOf(v) < 0) values.push(v);
        }
      }
    });
    return values;
  }

  function readValidations(sheet, firstDataRow) {
    var result = {};
    var model = (sheet.dataValidations && sheet.dataValidations.model) || {};
    Object.keys(model).forEach(function (addr) {
      var dv = model[addr];
      if (norm(dv.type) !== 'list') return;
      var formulae = dv.formulae || [];
      var source = formulae.length ? formulae[0] : '';
      var options = resolveDvOptions(sheet, source);
      if (!options.length) return;
      parseSqref(addr).forEach(function (rg) {
        if (rg.maxRow < firstDataRow) return;
        for (var c = rg.minCol; c <= rg.maxCol; c++) {
          var entry = result[c] || (result[c] = { options: [], source: source });
          options.forEach(function (o) { if (entry.options.indexOf(o) < 0) entry.options.push(o); });
        }
      });
    });
    return result;
  }

  function locateTagHeader(sheet) {
    var maxRow = Math.min(sheet.rowCount || 0, 20);
    var maxCol = sheet.columnCount || 0;
    for (var r = 1; r <= maxRow; r++) {
      var row = sheet.getRow(r);
      for (var c = 1; c <= maxCol; c++) {
        if (norm(plainValue(row.getCell(c))) === norm(CT.TEMPLATE_TAG_HEADER)) return { row: r, col: c };
      }
    }
    return null;
  }

  function detectKind(sheet, headerRow) {
    var labels = [];
    var maxCol = Math.min(sheet.columnCount || 0, 60);
    for (var r = headerRow; r < headerRow + 2 && r <= (sheet.rowCount || 0); r++) {
      var row = sheet.getRow(r);
      for (var c = 1; c <= maxCol; c++) {
        var txt = norm(plainValue(row.getCell(c)));
        if (txt) labels.push(txt);
      }
    }
    var joined = labels.join('|');
    if (joined.indexOf('hp侧') >= 0 || joined.indexOf('差压单位') >= 0) {
      throw new Error('暂不支持“压差”条件表（涉及 HP/LP 双侧物流）。');
    }
    if (joined.indexOf('基准物位') >= 0 || joined.indexOf('法兰间距') >= 0 || joined.indexOf('上部介质') >= 0) {
      throw new Error('暂不支持“物位”条件表（涉及上下部双相/界面信息）。');
    }
    if (joined.indexOf('采样点') >= 0 || joined.indexOf('返回点') >= 0) {
      throw new Error('暂不支持“分析”条件表（无单一物流号映射结构）。');
    }
    if (joined.indexOf('流量单位') >= 0) {
      if (joined.indexOf('开动作') >= 0 || joined.indexOf('故障位置') >= 0 || joined.indexOf('泄漏') >= 0) return 'valve';
      return 'flow';
    }
    if (joined.indexOf('流速') >= 0) return 'temperature';
    if (joined.indexOf('操作压力') >= 0) return 'pressure';
    throw new Error('无法识别模板类型：表头需包含“流量单位”“流速”或“操作压力”。');
  }

  function checkHeaderLayout(sheet, headerRow, spec) {
    var mismatches = [];
    Object.keys(spec.headers).forEach(function (colKey) {
      var column = Number(colKey);
      var parts = [];
      for (var r = headerRow; r < headerRow + 3 && r <= sheet.rowCount; r++) {
        var part = norm(plainValue(sheet.getRow(r).getCell(column)));
        if (part) parts.push(part);
      }
      if (parts.join('|').indexOf(norm(spec.headers[colKey])) < 0) {
        mismatches.push(colName(column - 1) + headerRow + ' 应包含“' + spec.headers[colKey] + '”');
      }
    });
    return mismatches;
  }

  /**
   * 扫描工作簿中的所有工作表，识别全部受支持的条件表（支持多 Sheet 模板合集）。
   */
  function scanTemplateSheets(book) {
    var candidates = [];
    var unsupported = [];
    book.worksheets.forEach(function (sheet) {
      var located = locateTagHeader(sheet);
      if (!located) return;
      try {
        var detected = detectKind(sheet, located.row);
        var spec = TEMPLATE_KINDS[detected];
        var mismatches = checkHeaderLayout(sheet, located.row, spec);
        if (mismatches.length) {
          unsupported.push({
            name: sheet.name,
            kind: detected,
            reason: spec.label + '条件表列布局不匹配：' + mismatches.join('；')
          });
          return;
        }
        candidates.push({
          sheet: sheet,
          name: sheet.name,
          header: located,
          kind: detected,
          label: spec.label,
          display_name: spec.display_name
        });
      } catch (e) {
        unsupported.push({ name: sheet.name, kind: null, reason: e.message });
      }
    });
    return { candidates: candidates, unsupported: unsupported };
  }

  function parseTemplate(book, templateKind, sheetName) {
    if (templateKind && !TEMPLATE_KINDS[templateKind]) {
      throw new Error('未知的条件表类型：' + templateKind);
    }

    var scan = scanTemplateSheets(book);
    if (!scan.candidates.length) {
      if (scan.unsupported.length) {
        throw new Error('未找到受支持的条件表工作表：' + scan.unsupported.map(function (u) {
          return '「' + u.name + '」(' + u.reason + ')';
        }).join('；'));
      }
      throw new Error('模板中找不到“仪表位号”表头。');
    }

    var chosen = null;
    if (sheetName) {
      chosen = scan.candidates.find(function (c) { return c.name === sheetName; }) || null;
      if (!chosen) {
        throw new Error('工作簿中未找到受支持的工作表「' + sheetName + '」。');
      }
      if (templateKind && chosen.kind !== templateKind) {
        throw new Error('工作表「' + chosen.name + '」为“' + chosen.label + '条件表”，与所选类型“' +
          TEMPLATE_KINDS[templateKind].label + '条件表”不符，请切换工作表或条件表类型。');
      }
    } else if (templateKind) {
      chosen = scan.candidates.find(function (c) { return c.kind === templateKind; }) || null;
      if (!chosen) {
        var foundDesc = scan.candidates.map(function (c) {
          return '「' + c.name + '」(' + c.label + ')';
        }).join('、');
        throw new Error('工作簿中未找到“' + TEMPLATE_KINDS[templateKind].label + '条件表”工作表；当前已识别到：' + foundDesc + '。');
      }
    } else {
      chosen = scan.candidates[0];
    }

    var target = chosen.sheet;
    var header = chosen.header;
    var kind = chosen.kind;
    var spec = TEMPLATE_KINDS[kind];

    var firstData = header.row + 4;
    var streamCol = spec.columns.stream_id;
    var tags = [];
    for (var row = firstData; row <= target.rowCount; row++) {
      var value = plainValue(target.getRow(row).getCell(header.col));
      if (value !== null && value !== undefined && String(value).trim()) {
        tags.push({
          tag: String(value).trim(),
          row: row,
          stream_id: CT.normalizeStreamId(cellText(plainValue(target.getRow(row).getCell(streamCol))))
        });
      }
    }

    return {
      kind: kind,
      label: spec.label,
      display_name: spec.display_name,
      sheet: target,
      header_row: header.row,
      first_data_row: firstData,
      tag_col: header.col,
      stream_col: streamCol,
      tags: tags,
      validations: readValidations(target, firstData),
      factors: spec.factors.slice(),
      output_name: spec.output_name,
      manual_columns: spec.manual_columns.slice(),
      design_note: spec.design_note || '',
      available_sheets: scan.candidates.map(function (c) {
        return { name: c.name, kind: c.kind, label: c.label, display_name: c.display_name };
      }),
      unsupported_sheets: scan.unsupported
    };
  }

  function buildTemplateRows(template, parsed) {
    var rows = [];
    var errors = [];
    var skipped = [];
    var seen = {};
    template.tags.forEach(function (item) {
      var tag = item.tag;
      var row = item.row;
      var streamId = item.stream_id;
      var records = streamId ? parsed.unique_streams[streamId.trim().toLowerCase()] : null;
      var entry = {
        instrument_tag: tag, row: row, stream_id: streamId,
        matched: !!(records && records.length), stream: records && records.length ? records[0] : null,
        error: null, skipped: false, reason: null
      };
      var tagKey = tag.toLowerCase();
      if (seen[tagKey]) {
        entry.error = '与第 ' + seen[tagKey] + ' 行仪表位号重复。';
        errors.push('第 ' + row + ' 行的仪表位号 ' + tag + ' 与第 ' + seen[tagKey] + ' 行重复。');
      } else {
        seen[tagKey] = row;
        if (!streamId) {
          entry.skipped = true;
          entry.reason = '“物流号”列为空，保留原行未改动';
          skipped.push({ row: row, instrument_tag: tag, reason: entry.reason });
        } else if (!records) {
          entry.skipped = true;
          entry.reason = '物料平衡表中没有物流号 ' + streamId + '，已跳过';
          skipped.push({ row: row, instrument_tag: tag, reason: entry.reason });
        }
      }
      rows.push(entry);
    });
    if (!rows.length) errors.push('模板数据区没有仪表位号。');
    else if (!rows.some(function (item) { return !item.skipped; })) errors.push('模板数据区的“物流号”列全部为空或未匹配，没有可生成的行。');
    return { rows: rows, errors: errors, skipped: skipped };
  }

  function pressureUnitOptions(template) {
    var spec = TEMPLATE_KINDS[template.kind];
    var pCol = (spec && spec.columns && spec.columns.pressure_unit) || 16;
    var dv = (template.validations[pCol] || {}).options || [];
    var merged = dv.slice();
    DEFAULT_PRESSURE_UNIT_OPTIONS.forEach(function (option) {
      var dup = CT.U && CT.U.pickPressureOption
        ? !!CT.U.pickPressureOption(merged, option)
        : merged.some(function (o) { return norm(o) === norm(option); });
      if (!dup) merged.push(option);
    });
    return merged;
  }

  function distinctPressureUnits(parsed) {
    var units = [];
    parsed.streams.forEach(function (stream) {
      var pressure = stream.properties.pressure;
      if (pressure && pressure.unit && units.indexOf(pressure.unit) < 0) units.push(pressure.unit);
    });
    return units;
  }

  T.plainValue = plainValue;
  T.parseSqref = parseSqref;
  T.resolveDvOptions = resolveDvOptions;
  T.readValidations = readValidations;
  T.locateTagHeader = locateTagHeader;
  T.detectKind = detectKind;
  T.scanTemplateSheets = scanTemplateSheets;
  T.parseTemplate = parseTemplate;
  T.buildTemplateRows = buildTemplateRows;
  T.pressureUnitOptions = pressureUnitOptions;
  T.distinctPressureUnits = distinctPressureUnits;
  T.DEFAULT_PRESSURE_UNIT_OPTIONS = DEFAULT_PRESSURE_UNIT_OPTIONS;

  CT.T = T;
})(window.CT);
