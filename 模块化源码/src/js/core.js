/*!
 * core.js — 常量、工具、工作簿读取、物料平衡表解析
 * 由 engine.py 移植；命名空间 window.CT
 */
window.CT = window.CT || {};
(function (CT) {
  'use strict';

  var BUILD_ID = '2026-12-10-web.14';
  var TEMPLATE_TAG_HEADER = '仪表位号';
  var TEMPLATE_FIRST_DATA_ROW = 8;
  var STREAM_NONE_MARKERS = ['无', 'none', 'n/a', 'na', '-', '—', '/'];
  var MISSING_MARKERS = ['', 'n/a', 'na', 'n.a.', 'not applicable', '不适用', '—', '-'];
  var TEMPERATURE_TARGET_UNIT = '℃';

  var FLOW_TEMPLATE_COLUMNS = {
    tag: 2, medium: 8, phase: 9,
    temperature_min: 10, temperature_normal: 11, temperature_max: 12,
    pressure_min: 13, pressure_normal: 14, pressure_max: 15, pressure_unit: 16,
    flow_min: 17, flow_normal: 18, flow_max: 19, flow_unit: 20,
    density_min: 21, density_max: 22, density_unit: 23, viscosity: 24,
    compressibility: 28, molecular_weight: 29,
    design_pressure_min: 37, design_pressure_max: 38,
    design_temperature_min: 39, design_temperature_max: 40,
    pipeline: 7, stream_id: 45
  };

  var TEMPERATURE_TEMPLATE_COLUMNS = {
    tag: 2, medium: 8, phase: 9,
    temperature_min: 10, temperature_normal: 11, temperature_max: 12,
    pressure_min: 13, pressure_normal: 14, pressure_max: 15, pressure_unit: 16,
    density_min: 20, density_max: 21, density_unit: 22, viscosity: 23,
    design_pressure_min: 25, design_pressure_max: 26, design_pressure_unit: 27,
    design_temperature_min: 28, design_temperature_max: 29,
    pipeline: 7, stream_id: 34
  };

  var PRESSURE_TEMPLATE_COLUMNS = {
    tag: 2, medium: 8, phase: 9,
    temperature_min: 10, temperature_normal: 11, temperature_max: 12,
    pressure_min: 13, pressure_normal: 14, pressure_max: 15, pressure_unit: 16,
    viscosity: 17,
    design_pressure_min: 20, design_pressure_max: 21, design_pressure_unit: 22,
    design_temperature_min: 23, design_temperature_max: 24,
    pipeline: 7, stream_id: 29
  };

  var VALVE_TEMPLATE_COLUMNS = {
    tag: 2, medium: 7, phase: 8,
    density_min: 9, density_max: 10, density_unit: 11, molecular_weight: 12,
    viscosity_min: 13, viscosity_max: 14, compressibility: 18,
    flow_min: 19, pressure_in_min: 20, pressure_out_min: 21, temperature_min: 22,
    flow_normal: 23, pressure_in_normal: 24, pressure_out_normal: 25, temperature_normal: 26,
    flow_max: 27, pressure_in_max: 28, pressure_out_max: 29, temperature_max: 30,
    pressure_unit: 31, flow_unit: 32,
    design_pressure_min: 44, design_pressure_max: 45,
    design_temperature_min: 46, design_temperature_max: 47,
    pipeline: 6, stream_id: 49
  };

  var TEMPLATE_KINDS = {
    flow: {
      label: '流量', display_name: '流量控制点条件表', columns: FLOW_TEMPLATE_COLUMNS,
      headers: {
        10: '温度', 13: '操作压力', 16: '压力单位', 17: '流量', 20: '流量单位',
        21: '密度', 23: '密度单位', 24: '粘度', 28: '压缩系数', 29: '分子量', 45: '物流号'
      },
      factors: ['flow'],
      output_name: '流量控制点条件表_已生成.xlsx',
      manual_columns: [
        '功能', '液体饱和蒸汽压（Mpaa）', '液体临界压力（Mpaa）', '绝热指数（Cp/Cv）',
        '允许压力损失', '压力损失单位', '最小电导率是否≥5μs/cm', '固体含量%',
        '是否腐蚀', '是否聚合', '毒性分级', '报警或联锁设定值'
      ],
      design_columns: ['设计压力', '设计温度']
    },
    temperature: {
      label: '温度', display_name: '温度控制点条件表', columns: TEMPERATURE_TEMPLATE_COLUMNS,
      headers: { 10: '温度', 13: '操作压力', 16: '压力单位', 20: '密度', 22: '密度单位', 23: '粘度', 34: '物流号' },
      factors: [],
      output_name: '温度控制点条件表_已生成.xlsx',
      manual_columns: ['流速', '数量', '功能', '用途', '流程图号', '管道编号', '是否聚合', '报警或联锁设定值'],
      design_columns: ['设计压力', '设计压力单位', '设计温度'],
      design_note: '设计压力单位仅在流体一览表反查命中时按 MPag 写入；未提供流体一览表时留空。'
    },
    pressure: {
      label: '压力', display_name: '压力控制点条件表', columns: PRESSURE_TEMPLATE_COLUMNS,
      headers: { 10: '温度', 13: '操作压力', 16: '压力单位', 17: '粘度', 29: '物流号' },
      factors: [],
      output_name: '压力控制点条件表_已生成.xlsx',
      manual_columns: ['数量', '用途', '功能', '流程图号', '管道编号', '毒性分级', '是否聚合', '报警或联锁设定值'],
      design_columns: ['设计压力', '设计压力单位', '设计温度'],
      design_note: '设计压力单位仅在流体一览表反查命中时按 MPag 写入；未提供流体一览表时留空。'
    },
    valve: {
      label: '控制阀', display_name: '自控阀门条件表', columns: VALVE_TEMPLATE_COLUMNS,
      headers: {
        7: '介质名称', 8: '介质状态', 9: '密度', 11: '密度单位', 12: '分子量', 13: '粘度',
        18: '压缩系数', 19: '流量', 20: '入口压力', 23: '流量', 26: '温度',
        31: '压力单位', 32: '流量单位', 49: '物流号'
      },
      factors: ['flow'],
      output_name: '自控阀门条件表_已生成.xlsx',
      manual_columns: [
        '数量', '用途', '流程图号', '管道编号', '液体饱和蒸汽压', '液体临界压力', 'Cp/Cv',
        '出口压力', '开动作时间', '关动作时间', '最大关闭压差', '反向最大关闭压差', '压差单位',
        '泄漏等级', '阀门故障位置', '固体含量', '是否腐蚀', '是否聚合', '毒性分级', '是否配手轮或手动机构'
      ],
      design_columns: ['设计压力', '设计温度']
    }
  };

  var NUMBER_FORMATS = {
    temperature_min: '0.0', temperature_normal: '0.0', temperature_max: '0.0',
    pressure_min: '#,##0.###', pressure_normal: '#,##0.###', pressure_max: '#,##0.###',
    pressure_in_min: '#,##0.###', pressure_in_normal: '#,##0.###', pressure_in_max: '#,##0.###',
    flow_min: '#,##0.###', flow_normal: '#,##0.###', flow_max: '#,##0.###',
    density_min: '#,##0.###', density_max: '#,##0.###',
    viscosity: '0.000', viscosity_min: '0.000', viscosity_max: '0.000',
    compressibility: '0.000', molecular_weight: '0.000'
  };

  var MISSING_SET = null;
  function missingSet() {
    if (!MISSING_SET) MISSING_SET = MISSING_MARKERS.map(norm);
    return MISSING_SET;
  }

  function norm(value) {
    var text = value ? String(value) : '';
    return text.normalize('NFKC').trim().toLowerCase().replace(/[\s\r\n\t]+/g, '');
  }

  function cellText(value) {
    if (value === null || value === undefined) return '';
    if (typeof value === 'number' && Number.isInteger(value)) return String(value);
    return String(value).trim();
  }

  function colName(index) {
    var name = '';
    var n = index + 1;
    while (n > 0) {
      var rem = (n - 1) % 26;
      name = String.fromCharCode(65 + rem) + name;
      n = Math.floor((n - 1) / 26);
    }
    return name;
  }

  function isMissing(value) {
    if (value === null || value === undefined) return true;
    if (typeof value === 'string') return missingSet().indexOf(norm(value)) >= 0;
    return false;
  }

  function normalizeStreamId(text) {
    var value = (text || '').trim();
    if (STREAM_NONE_MARKERS.indexOf(norm(value)) >= 0) return '';
    return value;
  }

  function formatZeroPaddedId(value, fmt) {
    if (!fmt) return String(value);
    var firstSection = String(fmt).split(';')[0].trim().replace(/^"(.*)"$/, '$1');
    if (/^0+$/.test(firstSection)) {
      return String(value).padStart(firstSection.length, '0');
    }
    return String(value);
  }

  var LABEL_ALIASES = {
    massflow: 'mass_flow', '质量流量': 'mass_flow',
    volumetricflow: 'volume_flow', '体积流量': 'volume_flow',
    molarflow: 'molar_flow', '摩尔流量': 'molar_flow',
    temperature: 'temperature', '温度': 'temperature',
    pressure: 'pressure', '压力': 'pressure',
    molecularweight: 'molecular_weight', '分子量': 'molecular_weight',
    density: 'density', '密度': 'density',
    heatcapacity: 'heat_capacity', '热容': 'heat_capacity',
    viscosity: 'viscosity', '粘度': 'viscosity', '黏度': 'viscosity',
    compressibilityfactor: 'compressibility', '压缩因子': 'compressibility',
    surfacetension: 'surface_tension', '表面张力': 'surface_tension'
  };

  var PHASE_HEADINGS = {
    '气相': 'gas', gas: 'gas', '液相': 'liquid', liquid: 'liquid', '固相': 'solid', solid: 'solid',
    '组成': 'composition', composition: 'composition',
    '物料性质': 'total', properties: 'total', '物料特性': 'total'
  };

  function labelKey(label) {
    return LABEL_ALIASES[norm(label)] || '';
  }

  function phaseKey(label) {
    return PHASE_HEADINGS[norm(label)] || '';
  }

  /* ---------------- 工作簿读取（SheetJS） ---------------- */

  function createReader(buffer) {
    var wb = XLSX.read(new Uint8Array(buffer), { type: 'array', cellNF: true, cellStyles: true });
    var cache = {};

    function sheet(name) {
      if (!(name in cache)) cache[name] = wb.Sheets[name];
      return cache[name];
    }

    function rangeOf(name) {
      var ws = sheet(name);
      if (!ws || !ws['!ref']) return null;
      return XLSX.utils.decode_range(ws['!ref']);
    }

    function cellAt(name, r, c) {
      var ws = sheet(name);
      var rg = rangeOf(name);
      if (!ws || !rg) return null;
      if (r < 0 || c < 0 || r > rg.e.r || c > rg.e.c) return null;
      return ws[XLSX.utils.encode_cell({ r: r, c: c })] || null;
    }

    return {
      sheetNames: wb.SheetNames.slice(),
      dimensions: function (name) {
        var rg = rangeOf(name);
        return rg ? [rg.e.r + 1, rg.e.c + 1] : [0, 0];
      },
      raw: function (name, r, c) {
        var cell = cellAt(name, r, c);
        return cell && cell.v !== undefined ? cell.v : null;
      },
      numberFormat: function (name, r, c) {
        var cell = cellAt(name, r, c);
        return cell && cell.z ? cell.z : 'General';
      },
      text: function (name, r, c, identifier) {
        var value = this.raw(name, r, c);
        if (value === null || value === undefined) return '';
        if (typeof value === 'number' && Number.isInteger(value)) {
          if (identifier) {
            return formatZeroPaddedId(value, this.numberFormat(name, r, c));
          }
          return String(value);
        }
        return String(value).trim();
      }
    };
  }

  function findStreamHeader(reader, sheetName) {
    var dims = reader.dimensions(sheetName);
    var maxRow = Math.min(dims[0], 250);
    var maxCol = Math.min(dims[1], 15);
    for (var r = 0; r < maxRow; r++) {
      for (var c = 0; c < maxCol; c++) {
        var label = norm(reader.raw(sheetName, r, c));
        if (['物流点号', '物流号', 'streamnumber', 'streamno', 'streamid'].indexOf(label) >= 0) {
          return [r, c];
        }
      }
    }
    return null;
  }

  function dataValue(reader, sheetName, r, c, unit) {
    var raw = reader.raw(sheetName, r, c);
    var address = colName(c) + (r + 1);
    if (isMissing(raw)) {
      var key = norm(raw);
      var state = (typeof raw === 'string' && key !== '' && key !== '-' && key !== '—') ? 'not_applicable' : 'missing';
      return { value: null, state: state, unit: unit, sheet: sheetName, cell: address };
    }
    if (typeof raw === 'number') {
      if (!Number.isFinite(raw)) return { value: null, state: 'invalid', unit: unit, sheet: sheetName, cell: address };
      return { value: raw, state: 'value', unit: unit, sheet: sheetName, cell: address };
    }
    if (typeof raw === 'boolean') {
      return { value: raw, state: 'value', unit: unit, sheet: sheetName, cell: address };
    }
    var text = String(raw).trim();
    var number = Number(text.replace(/,/g, ''));
    if (text !== '' && Number.isFinite(number)) {
      return { value: number, state: 'value', unit: unit, sheet: sheetName, cell: address };
    }
    return { value: text, state: 'value', unit: unit, sheet: sheetName, cell: address };
  }

  function parseMaterialBalance(buffer) {
    var reader = createReader(buffer);
    var occurrences = [];
    var detectedSheets = [];
    var warnings = [];

    reader.sheetNames.forEach(function (sheetName) {
      var located = findStreamHeader(reader, sheetName);
      if (!located) return;
      var headerRow = located[0];
      var labelCol = located[1];
      var dims = reader.dimensions(sheetName);
      var rows = dims[0];
      var cols = dims[1];
      var idStart = labelCol + 1;
      while (idStart < cols && !reader.text(sheetName, headerRow, idStart, true)) idStart++;
      if (idStart >= cols) {
        warnings.push('工作表“' + sheetName + '”发现物流点号表头，但没有可读取的物流号列。');
        return;
      }
      detectedSheets.push(sheetName);
      var unitCol = (labelCol + 1 < idStart) ? labelCol + 1 : null;
      var columnIds = [];
      for (var c = idStart; c < cols; c++) {
        var streamId = reader.text(sheetName, headerRow, c, true);
        if (streamId) columnIds.push([c, streamId]);
      }
      if (!columnIds.length) {
        warnings.push('工作表“' + sheetName + '”没有有效物流号。');
        return;
      }
      var pageStreams = {};
      columnIds.forEach(function (pair) {
        pageStreams[pair[0]] = {
          stream_id: pair[1], sheet: sheetName, id_cell: colName(pair[0]) + (headerRow + 1),
          description: '', from_node: '', to_node: '', phase: '',
          properties: {}, phase_properties: {}, phase_fractions: {}, composition: {}
        };
      });

      var section = '';
      for (var r = headerRow + 1; r < rows; r++) {
        var label = reader.text(sheetName, r, labelCol);
        var unit = unitCol !== null ? reader.text(sheetName, r, unitCol) : '';
        var nlabel = norm(label);
        var heading = phaseKey(label);
        if (heading) { section = heading; continue; }

        var fieldName;
        if (nlabel === '描述' || nlabel === '介质描述' || nlabel === 'description' || nlabel === 'fluidname') fieldName = 'description';
        else if (nlabel === 'from' || nlabel === '起点' || nlabel === '来源设备' || nlabel === 'fromequipment') fieldName = 'from_node';
        else if (nlabel === 'to' || nlabel === '终点' || nlabel === '去向设备' || nlabel === 'toequipment') fieldName = 'to_node';
        else if (nlabel === '物料相态' || nlabel === '相态' || nlabel === 'phase') fieldName = 'phase';
        else if (nlabel === '气相摩尔分率' || nlabel === '气相分率') fieldName = 'gas_fraction';
        else if (nlabel === '液相摩尔分率' || nlabel === '液相分率') fieldName = 'liquid_fraction';
        else if (nlabel === '固相摩尔分率' || nlabel === '固相分率') fieldName = 'solid_fraction';
        else fieldName = labelKey(label);

        Object.keys(pageStreams).forEach(function (colKey) {
          var stream = pageStreams[colKey];
          var col = Number(colKey);
          if (fieldName === 'description' || fieldName === 'from_node' || fieldName === 'to_node' || fieldName === 'phase') {
            var textValue = reader.text(sheetName, r, col);
            if (fieldName === 'description') stream.description = textValue;
            else if (fieldName === 'from_node') stream.from_node = textValue;
            else if (fieldName === 'to_node') stream.to_node = textValue;
            else stream.phase = textValue;
            return;
          }
          if (fieldName === 'gas_fraction' || fieldName === 'liquid_fraction' || fieldName === 'solid_fraction') {
            stream.phase_fractions[fieldName.replace('_fraction', '')] = dataValue(reader, sheetName, r, col, unit);
            return;
          }
          if (section === 'composition' && unit) {
            stream.composition[label.trim()] = dataValue(reader, sheetName, r, col, unit);
            return;
          }
          if (!fieldName) return;
          var value = dataValue(reader, sheetName, r, col, unit);
          if (section === 'total') stream.properties[fieldName] = value;
          else if (section === 'gas' || section === 'liquid' || section === 'solid') {
            if (!stream.phase_properties[section]) stream.phase_properties[section] = {};
            stream.phase_properties[section][fieldName] = value;
          } else if (['temperature', 'pressure', 'molecular_weight', 'mass_flow', 'volume_flow', 'molar_flow'].indexOf(fieldName) >= 0) {
            stream.properties[fieldName] = value;
          } else if (section === 'composition' && unit) {
            stream.composition[label.trim()] = value;
          }
        });
      }
      Object.keys(pageStreams).forEach(function (k) { occurrences.push(pageStreams[k]); });
    });

    if (!occurrences.length) {
      throw new Error('没有识别到物流数据页。请确认表内包含“物流点号”或“物流号”表头及物流数据列。');
    }

    var groups = {};
    occurrences.forEach(function (stream) {
      var key = stream.stream_id.trim().toLowerCase();
      if (!groups[key]) groups[key] = [];
      groups[key].push(stream);
    });
    var duplicates = Object.keys(groups).filter(function (k) { return groups[k].length > 1; }).map(function (k) {
      return {
        stream_id: groups[k][0].stream_id,
        occurrences: groups[k].map(function (s) {
          return { sheet: s.sheet, cell: s.id_cell, description: s.description, from: s.from_node, to: s.to_node };
        })
      };
    });

    return { streams: occurrences, unique_streams: groups, duplicates: duplicates, sheets: detectedSheets, warnings: warnings };
  }

  function validateBalanceContract(parsed, U) {
    var errors = [];
    if (!parsed.streams.length) {
      errors.push('物料平衡表没有识别到物流数据页（需要“物流点号”表头）。');
      return errors;
    }
    if (!parsed.streams.some(function (s) { return (s.phase || '').trim(); })) {
      errors.push('物料平衡表缺少“物料相态”行（气/汽/液/固）。');
    }
    var buckets = { temperature: [], pressure: [], flow: [], density: [], viscosity: [] };
    var missingUnits = [];
    parsed.streams.forEach(function (stream) {
      [['temperature', '温度'], ['pressure', '压力'], ['mass_flow', '质量流量'], ['volume_flow', '体积流量'], ['molar_flow', '摩尔流量']].forEach(function (pair) {
        var prop = stream.properties[pair[0]];
        if (!prop || prop.state !== 'value') return;
        if (!prop.unit) { missingUnits.push(stream.stream_id + ' 的' + pair[1]); return; }
        if (pair[0] === 'temperature') buckets.temperature.push(prop.unit);
        else if (pair[0] === 'pressure') buckets.pressure.push(prop.unit);
        else buckets.flow.push(prop.unit);
      });
      ['gas', 'liquid', 'solid'].forEach(function (section) {
        var props = stream.phase_properties[section] || {};
        [['density', 'density', '密度'], ['viscosity', 'viscosity', '粘度']].forEach(function (trio) {
          var prop = props[trio[0]];
          if (!prop || prop.state !== 'value') return;
          if (!prop.unit) { missingUnits.push(stream.stream_id + ' 的' + trio[2]); return; }
          buckets[trio[1]].push(prop.unit);
        });
      });
    });
    if (missingUnits.length) {
      errors.push('物料平衡表有 ' + missingUnits.length + ' 处带数值但缺少单位：' + missingUnits.slice(0, 5).join('、') + '（需在单位列补齐）。');
    }
    function bad(list, table, label, hint) {
      var uniq = [];
      list.forEach(function (u) { if (uniq.indexOf(u) < 0) uniq.push(u); });
      var invalid = uniq.filter(function (u) { return !(norm(u) in table); }).sort();
      if (invalid.length) errors.push('物料平衡表' + label + '单位无法识别：' + invalid.join('、') + '（' + hint + '）。');
    }
    var units = U || CT.U;
    bad(buckets.temperature, units.TEMPERATURE_UNITS, '温度', '示例：℃、°C、K、°F');
    bad(buckets.pressure, units.PRESSURE_UNITS, '压力', '需标明绝压/表压，如 kPaa、kPag、MPaa、MPag');
    bad(buckets.flow, units.FLOW_UNITS, '流量', '示例：kg/h、m3/h、Nm3/h、kmol/h');
    bad(buckets.density, units.DENSITY_UNITS, '密度', '示例：kg/m3、kg/Nm3');
    var viscInvalid = [];
    buckets.viscosity.forEach(function (u) {
      var key = norm(u);
      if (['mpa·s', 'mpa.s', 'mpas', 'cp'].indexOf(key) < 0 && viscInvalid.indexOf(u) < 0) viscInvalid.push(u);
    });
    if (viscInvalid.length) errors.push('物料平衡表粘度单位无法识别：' + viscInvalid.sort().join('、') + '（示例：cP、mPa·s）。');
    return errors;
  }

  CT.BUILD_ID = BUILD_ID;
  CT.TEMPLATE_TAG_HEADER = TEMPLATE_TAG_HEADER;
  CT.TEMPLATE_FIRST_DATA_ROW = TEMPLATE_FIRST_DATA_ROW;
  CT.TEMPERATURE_TARGET_UNIT = TEMPERATURE_TARGET_UNIT;
  CT.TEMPLATE_KINDS = TEMPLATE_KINDS;
  CT.NUMBER_FORMATS = NUMBER_FORMATS;
  CT.norm = norm;
  CT.cellText = cellText;
  CT.colName = colName;
  CT.isMissing = isMissing;
  CT.normalizeStreamId = normalizeStreamId;
  CT.formatZeroPaddedId = formatZeroPaddedId;
  CT.labelKey = labelKey;
  CT.phaseKey = phaseKey;
  CT.createReader = createReader;
  CT.dataValue = dataValue;
  CT.parseMaterialBalance = parseMaterialBalance;
  CT.validateBalanceContract = validateBalanceContract;
})(window.CT);
