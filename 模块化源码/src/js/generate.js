/*!
 * generate.js — 主生成流程（流量 / 温度 / 压力 / 控制阀）与生成校验页
 * 命名空间 window.CT.G
 */
window.CT = window.CT || {};
(function (CT) {
  'use strict';

  var G = {};
  var U = CT.U;
  var T = CT.T;
  var F = CT.F;
  var norm = CT.norm;
  var cellText = CT.cellText;
  var colName = CT.colName;
  var TEMPLATE_KINDS = CT.TEMPLATE_KINDS;
  var NUMBER_FORMATS = CT.NUMBER_FORMATS;

  var DESIGN_FIELDS = ['design_pressure_min', 'design_pressure_max', 'design_pressure_unit', 'design_temperature_min', 'design_temperature_max'];

  function pushUnique(list, item) {
    if (item && list.indexOf(item) < 0) list.push(item);
  }

  function matchDesignPressureUnit(rawUnit, designPressureOptions) {
    if (!rawUnit) return null;
    if (designPressureOptions && designPressureOptions.length) {
      var matched = U.pickPressureOption(designPressureOptions, rawUnit) || U.pickOption(designPressureOptions, [rawUnit, 'MPa(g)', 'MPag', 'MPaG']);
      if (matched) return matched;
    }
    return rawUnit;
  }

  /* ---------------- 控制阀 ---------------- */

  function valveValues(stream, phase, steam, k, pressureUnit, atm, options) {
    var values = {};
    var warnings = [];
    var provenance = [];
    var temperatureK = null;
    var pressureAbs = null;
    var temperatureNormal = null;
    var zInfo = U.resolveCompressibility(stream, phase);
    var zVal = zInfo.valid ? zInfo.value : null;

    try {
      var sourceTemp = stream.properties.temperature;
      var tempValue = U.numeric(sourceTemp, '温度');
      var tempUnit = sourceTemp.unit ? String(sourceTemp.unit).trim() : '';
      if (!tempUnit) throw new Error('来源温度缺少单位，按第一原则拒填。');
      temperatureK = U.temperatureToK(tempValue, tempUnit);
      if (temperatureK <= 0) throw new Error('热力学温度必须大于 0 K。');
      temperatureNormal = U.temperatureFromK(temperatureK, CT.TEMPERATURE_TARGET_UNIT);
      values.temperature_min = temperatureNormal;
      values.temperature_normal = temperatureNormal;
      values.temperature_max = temperatureNormal;
      provenance.push(sourceTemp.sheet + '!' + sourceTemp.cell + '（' + tempUnit + '）');
    } catch (e) {
      warnings.push('温度：' + e.message);
    }

    try {
      var sourcePressure = stream.properties.pressure;
      var pressureValue = U.numeric(sourcePressure, '压力');
      var converted = U.pressureToKpaAbs(pressureValue, sourcePressure.unit, atm);
      pressureAbs = converted.kpa;
      if (pressureAbs <= 0) throw new Error('绝对压力必须大于 0 kPa(a)。');
      if (converted.assumed) {
        warnings.push('压力：来源单位“' + (sourcePressure.unit || '未标注') + '”未标明绝压/表压，已按绝压 kPa(a) 处理，请确认。');
      }
      if (pressureAbs > U.PRESSURE_SANITY_KPA) {
        warnings.push('压力：来源 ' + sourcePressure.unit + ' = ' + pressureValue + '，换算为绝压 ' + pressureAbs.toFixed(1) + ' kPa(a)，数量级异常，请核对单位标记。');
      }
      var pressureNormal = U.pressureFromKpaAbs(pressureAbs, pressureUnit, atm);
      values.pressure_in_normal = pressureNormal;
      values.pressure_in_min = pressureNormal;
      values.pressure_in_max = pressureNormal;
      values.pressure_unit = pressureUnit;
      provenance.push(sourcePressure.sheet + '!' + sourcePressure.cell + '（' + (sourcePressure.unit || '未标注') + ' → 绝压）');
    } catch (e) {
      warnings.push('压力：' + e.message);
    }

    var mixed = phase === '' && norm(stream.phase).indexOf('混合') >= 0;
    var flowOption = U.flowUnitFor(phase, steam, mixed, options.flow || []);
    try {
      if (!flowOption) throw new Error('没有可用的目标流量单位。');
      var dimensionInfo = U.FLOW_UNITS[norm(flowOption)];
      if (!dimensionInfo) throw new Error('目标流量单位 ' + flowOption + ' 未配置换算规则。');
      var sourceFlow = U.phaseOrTotal(stream, phase, U.FLOW_DIMENSION_PROPERTY[dimensionInfo[0]]);
      var flowValue = U.numeric(sourceFlow, U.FLOW_DIMENSION_LABEL[dimensionInfo[0]]);
      if (flowValue < 0) throw new Error('来源流量为负值，请先确认流量方向和数据口径。');
      var flowNeedsZ = U.needsNormalVolumeConversion(U.FLOW_UNITS, sourceFlow.unit, flowOption);
      if (flowNeedsZ && !zInfo.valid) {
        throw new Error('工况/标况体积换算缺少有效气体压缩系数 Z，按第一原则拒填。');
      }
      values.flow_normal = U.convertFlow(flowValue, sourceFlow.unit, flowOption, temperatureK, pressureAbs, zVal);
      values.flow_min = U.convertFlow(flowValue * k.flow[0], sourceFlow.unit, flowOption, temperatureK, pressureAbs, zVal);
      values.flow_max = U.convertFlow(flowValue * k.flow[1], sourceFlow.unit, flowOption, temperatureK, pressureAbs, zVal);
      values.flow_unit = flowOption;
      provenance.push(sourceFlow.sheet + '!' + sourceFlow.cell + '（' + sourceFlow.unit + '）');
      if (flowNeedsZ && zInfo.valid) {
        pushUnique(provenance, zInfo.prop.sheet + '!' + zInfo.prop.cell + '（Z=' + zInfo.value + '）');
      }
    } catch (e) {
      warnings.push('流量：' + e.message);
      if (flowOption) values.flow_unit = flowOption;
    }

    var densityOption = U.densityUnitFor(phase, steam, options.density || []);
    var sourceDensity = phase && stream.phase_properties[phase] ? stream.phase_properties[phase].density : null;
    try {
      if (!densityOption) throw new Error('相态无法确定密度单位。');
      var densityValue = U.numeric(sourceDensity, '密度');
      if (densityValue < 0) throw new Error('密度不能为负值。');
      var sourceDensityUnit = sourceDensity && sourceDensity.unit ? String(sourceDensity.unit).trim() : '';
      if (!sourceDensityUnit) throw new Error('来源密度缺少单位，按第一原则拒填。');
      var densityNeedsZ = U.needsNormalVolumeConversion(U.DENSITY_UNITS, sourceDensityUnit, densityOption);
      if (densityNeedsZ && !zInfo.valid) {
        throw new Error('工况/标况密度换算缺少有效气体压缩系数 Z，按第一原则拒填。');
      }
      var convertedDensity = U.convertDensity(densityValue, sourceDensityUnit, densityOption, temperatureK, pressureAbs, zVal);
      values.density_min = convertedDensity;
      values.density_max = convertedDensity;
      values.density_unit = densityOption;
      provenance.push(sourceDensity.sheet + '!' + sourceDensity.cell + '（' + sourceDensityUnit + '）');
      if (densityNeedsZ && zInfo.valid) {
        pushUnique(provenance, zInfo.prop.sheet + '!' + zInfo.prop.cell + '（Z=' + zInfo.value + '）');
      }
    } catch (e) {
      warnings.push('密度：' + e.message);
      if (densityOption) values.density_unit = densityOption;
    }

    var sourceViscosity = phase && stream.phase_properties[phase] ? stream.phase_properties[phase].viscosity : null;
    try {
      var viscosityValue = U.numeric(sourceViscosity, '粘度');
      var viscosityUnit = norm(sourceViscosity.unit);
      if (['mpa·s', 'mpa.s', 'mpas', 'cp'].indexOf(viscosityUnit) < 0) {
        throw new Error('来源单位“' + (sourceViscosity.unit || '') + '”未配置为 cP 等价单位。');
      }
      values.viscosity_min = viscosityValue;
      values.viscosity_max = viscosityValue;
      provenance.push(sourceViscosity.sheet + '!' + sourceViscosity.cell);
    } catch (e) {
      warnings.push('粘度：' + e.message);
    }

    var molecularWeight = stream.properties.molecular_weight;
    if (molecularWeight && molecularWeight.state === 'value') {
      values.molecular_weight = molecularWeight.value;
      provenance.push(molecularWeight.sheet + '!' + molecularWeight.cell);
    } else {
      warnings.push('分子量来源缺失。');
    }

    if (phase === 'gas') {
      if (zInfo.valid) {
        values.compressibility = zInfo.value;
        pushUnique(provenance, zInfo.prop.sheet + '!' + zInfo.prop.cell);
      } else {
        warnings.push('气体压缩系数 Z 来源缺失。');
      }
    } else if (phase) {
      warnings.push('气体压缩系数 Z 不适用于当前单一相态。');
    }

    warnings.push('出口压力：物料平衡表没有下游压力，需人工填写。');
    return {
      values: values,
      warnings: warnings,
      provenance: provenance,
      operating: {
        temperature: temperatureK !== null ? temperatureNormal : null,
        pressure_mpag: pressureAbs !== null ? (pressureAbs - atm) / 1000 : null
      }
    };
  }

  /* ---------------- 主流程 ---------------- */

  async function generate(balanceBuffer, templateBuffer, config, options) {
    options = options || {};
    var parsed = CT.parseMaterialBalance(balanceBuffer);
    var contractErrors = CT.validateBalanceContract(parsed, U);
    if (contractErrors.length) throw new Error(contractErrors.join('\n'));

    var book = new ExcelJS.Workbook();
    await book.xlsx.load(templateBuffer);
    var template = T.parseTemplate(book, options.templateKind || null, options.sheetName || null);
    var ws = template.sheet;
    var kind = template.kind;
    var spec = TEMPLATE_KINDS[kind];
    var cols = spec.columns;
    var firstData = template.first_data_row;
    var tagCol = template.tag_col;

    var mapping = T.buildTemplateRows(template, parsed);
    if (mapping.errors.length) throw new Error(mapping.errors.join('\n'));
    if (parsed.duplicates.length) {
      throw new Error(parsed.duplicates.map(function (d) {
        return '重复物流号 ' + d.stream_id + '：' + d.occurrences.map(function (o) { return o.sheet + '!' + o.cell; }).join(', ') + '。请修正来源表后重新导入。';
      }).join('\n'));
    }

    var fluidEntries = [];
    var fluidSheet = '';
    if (options.fluidBuffer) {
      var fluid = F.readFluidTable(options.fluidBuffer);
      fluidEntries = fluid.entries;
      fluidSheet = fluid.sheet;
    }
    var mediaCodes = [];
    var gradeCodes = [];
    fluidEntries.forEach(function (e) {
      if (mediaCodes.indexOf(e.media) < 0) mediaCodes.push(e.media);
      if (gradeCodes.indexOf(e.grade) < 0) gradeCodes.push(e.grade);
    });
    var designMatched = 0;
    var designAmbiguous = 0;
    var designUnmatched = 0;
    var designLog = [];

    var pressureUnit = String((config.units && config.units.pressure) || config.pressure_unit || 'kPa(a)').trim();
    if (!(norm(pressureUnit) in U.PRESSURE_UNITS)) throw new Error('不支持压力单位：' + pressureUnit);
    var factors = {};
    spec.factors.forEach(function (name) { factors[name] = U.factorPair(config, name); });

    var atmValue = config.atmospheric_pressure_kpa;
    var atm = (atmValue === null || atmValue === undefined || atmValue === '') ? NaN : Number(atmValue);
    var atmDefaulted = false;
    if (!Number.isFinite(atm) || atm <= 0) { atm = 101.325; atmDefaulted = true; }

    var normalized = [];
    mapping.rows.forEach(function (entry) {
      if (!entry.matched) return;
      normalized.push(entry);
    });
    if (!normalized.length) throw new Error('模板数据区没有可生成的仪表位号与物流号关联。');

    // 直接复用 parseTemplate 已按 firstData 解析的数据验证，避免重复解析
    var validations = template.validations || {};
    function optionsFor(column) { return (validations[column] && validations[column].options) || []; }
    var stateOptions = cols.phase ? optionsFor(cols.phase) : [];
    var flowOptions = cols.flow_unit ? optionsFor(cols.flow_unit) : [];
    var densityOptions = cols.density_unit ? optionsFor(cols.density_unit) : [];
    var viscosityOptions = cols.viscosity ? optionsFor(cols.viscosity) : [];
    var pressureOptions = cols.pressure_unit ? optionsFor(cols.pressure_unit) : [];
    var designPressureOptions = cols.design_pressure_unit ? optionsFor(cols.design_pressure_unit) : [];
    if (pressureOptions.length) {
      var matchedPressure = U.pickPressureOption(pressureOptions, pressureUnit);
      if (matchedPressure) pressureUnit = matchedPressure;
    }

    var autoColumns = Object.keys(cols).filter(function (name) {
      return name !== 'tag' && name !== 'pipeline';
    }).map(function (name) { return [name, cols[name]]; });

    // 模板固定人工列：生成器不写入、也不由流体表反查的列。
    // 设计压力/设计温度已单列（由流体一览表反查，见“设计温压反查明细”），不再混进人工清单。
    var manualColumns = (spec.manual_columns || []).filter(function (name) {
      return !/^设计/.test(name);
    });
    var fixedManualNote = manualColumns.length
      ? '模板固定列需人工填写（设计温压除外）：' + manualColumns.join('、')
      : '';

    var logRows = [];
    var allWarnings = [];
    var usedStateOptions = [];
    var usedFlowUnits = [];
    var usedDensityUnits = [];

    normalized.forEach(function (entry) {
      var stream = entry.stream;
      var streamId = entry.stream_id;
      var row = entry.row;

      function put(name, value) {
        var column = cols[name];
        if (!column || value === null || value === undefined) return;
        if (typeof value === 'number' && !Number.isFinite(value)) return;
        var cell = ws.getCell(row, column);
        cell.value = value;
        var fmt = NUMBER_FORMATS[name];
        if (fmt) cell.numFmt = fmt;
      }

      ws.getCell(row, tagCol).value = entry.instrument_tag;
      autoColumns.forEach(function (pair) {
        // 合并区域内非左上角单元格不可写，忽略即可
        try { ws.getCell(row, pair[1]).value = null; } catch (e) { /* 合并从属单元格 */ }
      });
      put('stream_id', streamId);
      put('medium', stream.description);

      var phase = U.phaseFor(stream);
      var steam = U.isSteam(stream);
      var zInfo = U.resolveCompressibility(stream, phase);
      var zVal = zInfo.valid ? zInfo.value : null;
      var rowWarnings = [];
      var provenance = [stream.sheet + '!' + stream.id_cell];
      var tK = null;
      var pAbs = null;
      var temperatureNormal = null;

      var mixed = phase === '' && norm(stream.phase).indexOf('混合') >= 0;
      var stateOption = U.stateOptionFor(phase, stream.phase, stateOptions);
      if (stateOption) {
        put('phase', stateOption);
        pushUnique(usedStateOptions, stateOption);
        if (mixed) rowWarnings.push('介质状态：混合相态“' + stream.phase + '”按 ' + stateOption + ' 写入，流量按 kg/h 计，密度/粘度需人工确认。');
      } else {
        rowWarnings.push('介质状态：相态“' + (stream.phase || '未填写') + '”不是单一相态（气/液/固），需人工确认。');
      }

      var pipelineValue = cols.pipeline ? cellText(T.plainValue(ws.getCell(row, cols.pipeline))) : '';

      if (kind === 'valve') {
        var valve = valveValues(stream, phase, steam, factors, pressureUnit, atm, { flow: flowOptions, density: densityOptions });
        rowWarnings = rowWarnings.concat(valve.warnings);
        provenance = provenance.concat(valve.provenance);
        Object.keys(valve.values).forEach(function (name) { put(name, valve.values[name]); });
        pushUnique(usedFlowUnits, valve.values.flow_unit);
        pushUnique(usedDensityUnits, valve.values.density_unit);

        if (fluidEntries.length) {
          var valveDesign = F.designLookup(pipelineValue, valve.operating.temperature, valve.operating.pressure_mpag, fluidEntries, mediaCodes, gradeCodes, atm);
          if (valveDesign.status === 'matched') designMatched++;
          else if (valveDesign.status === 'ambiguous') designAmbiguous++;
          else if (valveDesign.status === 'unmatched') designUnmatched++;
          if (valveDesign.values.design_pressure_unit) {
            valveDesign.values.design_pressure_unit = matchDesignPressureUnit(valveDesign.values.design_pressure_unit, designPressureOptions);
          }
          Object.keys(valveDesign.values).forEach(function (name) { put(name, valveDesign.values[name]); });
          DESIGN_FIELDS.forEach(function (name) {
            if (!(name in valveDesign.values) && cols[name]) ws.getCell(row, cols[name]).value = null;
          });
          designLog.push({ tag: entry.instrument_tag, pipeline: pipelineValue, status: valveDesign.status, note: valveDesign.note || '' });
        }
        logRows.push({
          instrument_tag: entry.instrument_tag, stream_id: streamId,
          source_sheet: stream.sheet, source_cell: stream.id_cell,
          status: rowWarnings.length ? '存在待人工补充项' : '自动字段已填充，模板固定列待人工填写',
          warnings: rowWarnings.concat(fixedManualNote ? [fixedManualNote] : []),
          provenance: provenance
        });
        Array.prototype.push.apply(allWarnings, rowWarnings);
        return;
      }

      // 温度
      try {
        var sourceTemp = stream.properties.temperature;
        var tValue = U.numeric(sourceTemp, '温度');
        var tempUnit = sourceTemp.unit ? String(sourceTemp.unit).trim() : '';
        if (!tempUnit) throw new Error('来源温度缺少单位，按第一原则拒填。');
        tK = U.temperatureToK(tValue, tempUnit);
        if (tK <= 0) throw new Error('热力学温度必须大于 0 K。');
        temperatureNormal = U.temperatureFromK(tK, CT.TEMPERATURE_TARGET_UNIT);
        put('temperature_min', temperatureNormal);
        put('temperature_normal', temperatureNormal);
        put('temperature_max', temperatureNormal);
        provenance.push(sourceTemp.sheet + '!' + sourceTemp.cell + '（' + tempUnit + '）');
      } catch (e) {
        rowWarnings.push('温度：' + e.message);
      }

      // 压力（仅写操作压力单位；设计压力单位留给流体一览表反查，未上传流体表时保持为空）
      try {
        var sourcePressure = stream.properties.pressure;
        var pValue = U.numeric(sourcePressure, '压力');
        var converted = U.pressureToKpaAbs(pValue, sourcePressure.unit, atm);
        pAbs = converted.kpa;
        if (pAbs <= 0) throw new Error('绝对压力必须大于 0 kPa(a)。');
        if (converted.assumed) {
          rowWarnings.push('压力：来源单位“' + (sourcePressure.unit || '未标注') + '”未标明绝压/表压，已按绝压 kPa(a) 处理，请确认。');
        }
        if (pAbs > U.PRESSURE_SANITY_KPA) {
          rowWarnings.push('压力：来源 ' + sourcePressure.unit + ' = ' + pValue + '，换算为绝压 ' + pAbs.toFixed(1) + ' kPa(a)，数量级异常；请核对物料平衡表压力单位标记（例如数值按 kPa 填写但单位写成 MPa）。');
        }
        var pressureNormal = U.pressureFromKpaAbs(pAbs, pressureUnit, atm);
        put('pressure_min', pressureNormal);
        put('pressure_normal', pressureNormal);
        put('pressure_max', pressureNormal);
        put('pressure_unit', pressureUnit);
        provenance.push(sourcePressure.sheet + '!' + sourcePressure.cell + '（' + (sourcePressure.unit || '未标注') + ' → 绝压）');
      } catch (e) {
        rowWarnings.push('压力：' + e.message);
      }

      // 流量（仅带流量列的模板）
      if (cols.flow_normal) {
        var desiredFlowDim = U.phaseFlowDimension(phase, steam);
        if (desiredFlowDim === null && mixed) desiredFlowDim = 'mass';
        var flowOption = U.flowUnitFor(phase, steam, mixed, flowOptions);
        if (flowOption === null) {
          rowWarnings.push('流量：相态“' + (stream.phase || '未填写') + '”无法确定流量基准（液体/气体/蒸汽/固体），需人工确认。');
        } else if (mixed) {
          rowWarnings.push('流量：混合相态按质量流量计（kg/h），密度与粘度留空待人工确认。');
        }
        try {
          if (!flowOption) throw new Error('没有可用的目标流量单位。');
          var targetDim = U.FLOW_UNITS[norm(flowOption)];
          if (!targetDim) throw new Error('目标流量单位 ' + flowOption + ' 未配置换算规则。');
          var propertyName = U.FLOW_DIMENSION_PROPERTY[targetDim[0]];
          var sourceFlow = U.phaseOrTotal(stream, phase, propertyName);
          var flowValue = U.numeric(sourceFlow, U.FLOW_DIMENSION_LABEL[targetDim[0]]);
          if (flowValue < 0) throw new Error('来源流量为负值，请先确认流量方向和数据口径。');
          var flowNeedsZ = U.needsNormalVolumeConversion(U.FLOW_UNITS, sourceFlow.unit, flowOption);
          if (flowNeedsZ && !zInfo.valid) {
            throw new Error('工况/标况体积换算缺少有效气体压缩系数 Z，按第一原则拒填。');
          }
          put('flow_min', U.convertFlow(flowValue * factors.flow[0], sourceFlow.unit, flowOption, tK, pAbs, zVal));
          put('flow_normal', U.convertFlow(flowValue, sourceFlow.unit, flowOption, tK, pAbs, zVal));
          put('flow_max', U.convertFlow(flowValue * factors.flow[1], sourceFlow.unit, flowOption, tK, pAbs, zVal));
          put('flow_unit', flowOption);
          pushUnique(usedFlowUnits, flowOption);
          provenance.push(sourceFlow.sheet + '!' + sourceFlow.cell + '（' + sourceFlow.unit + '）');
          if (flowNeedsZ && zInfo.valid) {
            pushUnique(provenance, zInfo.prop.sheet + '!' + zInfo.prop.cell + '（Z=' + zInfo.value + '）');
          }
        } catch (e) {
          rowWarnings.push('流量：' + e.message);
          if (flowOption) {
            put('flow_unit', flowOption);
            pushUnique(usedFlowUnits, flowOption);
          }
        }
      }

      // 密度
      var densityOption = U.densityUnitFor(phase, steam, densityOptions);
      if (!cols.density_min) {
        /* 模板没有密度列，跳过 */
      } else if (!densityOption) {
        rowWarnings.push('密度/粘度：物流相态“' + (stream.phase || '未填写') + '”不是单一相态，需人工确认。');
      } else {
        var sourceDensity = phase && stream.phase_properties[phase] ? stream.phase_properties[phase].density : null;
        try {
          var densityValue = U.numeric(sourceDensity, '密度');
          if (densityValue < 0) throw new Error('密度不能为负值。');
          var srcDensityUnit = sourceDensity && sourceDensity.unit ? String(sourceDensity.unit).trim() : '';
          if (!srcDensityUnit) throw new Error('来源密度缺少单位，按第一原则拒填。');
          var densityNeedsZ = U.needsNormalVolumeConversion(U.DENSITY_UNITS, srcDensityUnit, densityOption);
          if (densityNeedsZ && !zInfo.valid) {
            throw new Error('工况/标况密度换算缺少有效气体压缩系数 Z，按第一原则拒填。');
          }
          var convertedDensity = U.convertDensity(densityValue, srcDensityUnit, densityOption, tK, pAbs, zVal);
          put('density_min', convertedDensity);
          put('density_max', convertedDensity);
          put('density_unit', densityOption);
          pushUnique(usedDensityUnits, densityOption);
          provenance.push(sourceDensity.sheet + '!' + sourceDensity.cell + '（' + srcDensityUnit + '）');
          if (densityNeedsZ && zInfo.valid) {
            pushUnique(provenance, zInfo.prop.sheet + '!' + zInfo.prop.cell + '（Z=' + zInfo.value + '）');
          }
        } catch (e) {
          rowWarnings.push('密度：' + e.message);
          if (densityOption) {
            put('density_unit', densityOption);
            pushUnique(usedDensityUnits, densityOption);
          }
        }
      }

      // 粘度
      if (cols.viscosity) {
        var sourceViscosity = phase && stream.phase_properties[phase] ? stream.phase_properties[phase].viscosity : null;
        try {
          var viscosity = U.numeric(sourceViscosity, '粘度');
          var viscosityUnit = norm(sourceViscosity.unit);
          if (['mpa·s', 'mpa.s', 'mpas', 'cp'].indexOf(viscosityUnit) < 0) {
            throw new Error('来源单位“' + (sourceViscosity.unit || '') + '”未配置为 cP 等价单位。');
          }
          var targetViscosity = viscosityOptions.length ? U.pickOption(viscosityOptions, ['cP', 'mPa·s']) : 'cP';
          if (targetViscosity === null) rowWarnings.push('粘度单位：模板下拉项中没有 cP / mPa·s，已留空。');
          else {
            put('viscosity', viscosity);
            provenance.push(sourceViscosity.sheet + '!' + sourceViscosity.cell);
          }
        } catch (e) {
          rowWarnings.push('粘度：' + e.message);
        }
      }

      // 压缩系数
      if (cols.compressibility) {
        if (phase === 'gas') {
          if (zInfo.valid) {
            put('compressibility', zInfo.value);
            pushUnique(provenance, zInfo.prop.sheet + '!' + zInfo.prop.cell);
          } else {
            rowWarnings.push('气体压缩系数 Z 来源缺失或标记为不适用。');
          }
        } else {
          rowWarnings.push(phase ? '气体压缩系数 Z 不适用于当前单一相态。' : '气体压缩系数 Z：混合相态需人工确认。');
        }
      }

      // 分子量
      if (cols.molecular_weight) {
        var mw = stream.properties.molecular_weight;
        if (mw && mw.state === 'value') {
          put('molecular_weight', mw.value);
          provenance.push(mw.sheet + '!' + mw.cell);
        } else {
          rowWarnings.push('分子量来源缺失。');
        }
      }

      // 设计温压（仅在上传流体一览表并成功匹配时写入设计压力/设计压力单位/设计温度）
      if (fluidEntries.length) {
        var operatingPressureMpag = pAbs !== null ? (pAbs - atm) / 1000 : null;
        var design = F.designLookup(pipelineValue, temperatureNormal, operatingPressureMpag, fluidEntries, mediaCodes, gradeCodes, atm);
        if (design.status === 'matched') designMatched++;
        else if (design.status === 'ambiguous') designAmbiguous++;
        else if (design.status === 'unmatched') designUnmatched++;
        if (design.values.design_pressure_unit) {
          design.values.design_pressure_unit = matchDesignPressureUnit(design.values.design_pressure_unit, designPressureOptions);
        }
        Object.keys(design.values).forEach(function (name) { put(name, design.values[name]); });
        DESIGN_FIELDS.forEach(function (name) {
          if (!(name in design.values) && cols[name]) ws.getCell(row, cols[name]).value = null;
        });
        designLog.push({ tag: entry.instrument_tag, pipeline: pipelineValue, status: design.status, note: design.note || '' });
      }

      logRows.push({
        instrument_tag: entry.instrument_tag, stream_id: streamId,
        source_sheet: stream.sheet, source_cell: stream.id_cell,
        status: rowWarnings.length ? '存在待人工补充项' : '自动字段已填充，模板固定列待人工填写',
        warnings: rowWarnings.concat(fixedManualNote ? [fixedManualNote] : []),
        provenance: provenance
      });
      Array.prototype.push.apply(allWarnings, rowWarnings);
    });

    if (!logRows.length) throw new Error('模板数据区没有可生成的仪表位号与物流号关联。');

    var lastRow = mapping.rows.reduce(function (max, item) { return Math.max(max, item.row); }, firstData);
    try {
      ws.pageSetup.printArea = 'A1:' + colName((ws.columnCount || 1) - 1) + Math.max(lastRow, firstData);
    } catch (e) { /* 页面设置失败不影响内容 */ }

    addValidationSheet(book, logRows, parsed.sheets, config, {
      temperature_unit: CT.TEMPERATURE_TARGET_UNIT,
      pressure_unit: pressureUnit,
      pressure_source_units: T.distinctPressureUnits(parsed),
      state_options: usedStateOptions,
      flow_units: usedFlowUnits,
      density_units: usedDensityUnits,
      skipped: mapping.skipped,
      template_label: spec.label,
      template_display: spec.display_name,
      sheet_name: template.sheet.name,
      multi_sheet: !!(template.available_sheets && template.available_sheets.length > 1),
      manual_columns: manualColumns,
      has_flow: !!cols.flow_normal,
      has_density: !!cols.density_min,
      atm_defaulted: atmDefaulted,
      fluid_name: options.fluidName || '',
      fluid_rows: fluidEntries.length,
      fluid_sheet: fluidSheet,
      design_matched: designMatched,
      design_ambiguous: designAmbiguous,
      design_unmatched: designUnmatched,
      design_note: spec.design_note || '',
      design_log: designLog,
      media_codes: mediaCodes,
      grade_codes: gradeCodes
    });

    var output = await book.xlsx.writeBuffer();
    return {
      buffer: output,
      logRows: logRows,
      warnings: allWarnings,
      skipped: mapping.skipped,
      parsed: parsed,
      template: template,
      outputName: spec.output_name,
      meta: {
        kind: kind, label: spec.label, sheet: template.sheet.name,
        pressure_unit: pressureUnit,
        design_matched: designMatched, design_ambiguous: designAmbiguous, design_unmatched: designUnmatched,
        fluid_rows: fluidEntries.length,
        design_log: designLog,
        media_codes: mediaCodes,
        grade_codes: gradeCodes,
        manual_columns: manualColumns
      }
    };
  }

  /* ---------------- 生成校验页 ---------------- */

  function addValidationSheet(book, rows, sourceSheets, config, meta) {
    var checkSheetName = (meta && meta.multi_sheet && meta.sheet_name) ? ('生成校验_' + meta.sheet_name) : '生成校验';
    var existing = book.getWorksheet(checkSheetName);
    if (existing) book.removeWorksheet(existing.id);
    var sheet = book.addWorksheet(checkSheetName);
    var cursor = 1;

    var WIDTHS = { 1: 20, 2: 16, 3: 20, 4: 18, 5: 24, 6: 64, 7: 52 };

    function appendRow(values) {
      values.forEach(function (value, index) {
        sheet.getCell(cursor, index + 1).value = value === null || value === undefined ? null : value;
      });
      cursor++;
    }

    /** 说明行：B:G 合并，自动换行并按内容估算行高，避免文字被行高裁掉。 */
    function appendInfo(label, text) {
      sheet.getCell(cursor, 1).value = label;
      sheet.getCell(cursor, 2).value = text === null || text === undefined ? '' : String(text);
      sheet.mergeCells(cursor, 2, cursor, 7);
      var cell = sheet.getCell(cursor, 2);
      cell.alignment = { vertical: 'top', wrapText: true };
      sheet.getRow(cursor).height = estimateHeight(text, 132);
      cursor++;
    }

    function visualWidth(text) {
      var n = 0;
      var s = String(text || '');
      for (var i = 0; i < s.length; i++) n += s.charCodeAt(i) > 255 ? 2 : 1;
      return n;
    }

    function estimateHeight(text, charsPerLine) {
      if (!text) return 18;
      var lines = String(text).split('\n').reduce(function (sum, line) {
        return sum + Math.max(1, Math.ceil(visualWidth(line) / charsPerLine));
      }, 0);
      return Math.min(180, Math.max(18, lines * 14 + 5));
    }

    appendRow(['仪表位号', '物流号', '来源工作表', '来源单元格', '自动填充状态', '待人工补充', '来源追溯']);
    rows.forEach(function (item) {
      appendRow([
        item.instrument_tag, String(item.stream_id), item.source_sheet, item.source_cell,
        item.status, item.warnings.join('；') || '无', item.provenance.join('；')
      ]);
    });

    appendRow([]);
    appendInfo('数据页识别', '按物流点号与属性行结构识别；不依赖页签名或页数。');
    appendInfo('识别到的数据页', (sourceSheets || []).join('、'));
    appendInfo('系统版本', CT.BUILD_ID);
    appendInfo('模板类型', (meta.template_display || ((meta.template_label || '') + '控制点条件表')) +
      (meta.sheet_name ? '（工作表「' + meta.sheet_name + '」）' : ''));
    appendInfo('物流号来源', '读取自仪表工艺条件表“物流号”列；空物流号行原样保留不清空（适用于吹扫/循环分支等无物流号管线）。');
    appendInfo('工况/标况换算口径', '真实气体状态方程，采用物料平衡表气相压缩系数 Z（标况按 0 ℃、101.325 kPa(a)、Z_n=1.0）；缺失有效 Z 时按第一原则拒填留空。');
    appendInfo('温压极值口径', '温度与压力的最小/正常/最大值均直接取物料平衡表原值（不做系数缩放）；仅流量按 Kmin/Kmax 计算最小/最大值。');
    if (meta.skipped && meta.skipped.length) {
      appendInfo('已跳过的模板行', meta.skipped.map(function (item) {
        return '第 ' + item.row + ' 行 ' + item.instrument_tag + '：' + item.reason;
      }).join('；'));
    } else {
      appendInfo('已跳过的模板行', '无');
    }
    appendInfo('温度目标单位', meta.temperature_unit);
    appendInfo('压力来源单位（物料平衡表）', (meta.pressure_source_units || []).join('、') || '未标注');
    appendInfo('压力目标单位', meta.pressure_unit);
    appendInfo('介质状态下拉匹配', (meta.state_options || []).join('、') || '未匹配到模板下拉项');
    if (meta.has_flow) appendInfo('流量单位匹配', (meta.flow_units || []).join('、') || '未匹配到模板下拉项');
    if (meta.has_density) appendInfo('密度单位匹配', (meta.density_units || []).join('、') || '未匹配到模板下拉项');

    if (meta.manual_columns && meta.manual_columns.length) {
      appendInfo('模板固定人工列（' + meta.manual_columns.length + ' 项）', meta.manual_columns.join('、') + '；物料平衡表不提供这些字段，需人工补充或确认不适用。');
    }
    if (meta.fluid_rows) {
      appendInfo('设计压力 / 设计温度', '不计入上列人工项，由流体一览表按管线号反查；结果见「设计温压反查明细」。');
    }
    if (meta.design_note) appendInfo('设计压力单位说明', meta.design_note);

    if (meta.fluid_rows) {
      appendInfo('流体一览表', (meta.fluid_name || '流体一览表') + '（工作表「' + (meta.fluid_sheet || '—') + '」，有效数据 ' + meta.fluid_rows + ' 行）');
      appendInfo('介质代号', (meta.media_codes || []).join('、') || '未读取到');
      appendInfo('管道等级', (meta.grade_codes || []).join('、') || '未读取到');
      appendInfo('设计温压反查', '已匹配 ' + meta.design_matched + ' 行；多行匹配 ' + meta.design_ambiguous +
        ' 行；无匹配 ' + meta.design_unmatched + ' 行。多行匹配与无匹配的行均留空，原因见下表逐行明细。');
    } else {
      appendInfo('设计温压反查', '未提供流体一览表，设计压力、设计压力单位与设计温度均留空待人工填写。');
    }

    appendInfo('目标单位', JSON.stringify((config.units || {})));
    var factorValues = config.factors || {};
    var mins = {};
    var maxes = {};
    Object.keys(factorValues).forEach(function (key) {
      if (factorValues[key] && typeof factorValues[key] === 'object') {
        mins[key] = factorValues[key].min;
        maxes[key] = factorValues[key].max;
      }
    });
    appendInfo('流量最小值系数 Kmin', Object.keys(mins).length ? JSON.stringify(mins) : '无（当前表不含流量缩放）');
    appendInfo('流量最大值系数 Kmax', Object.keys(maxes).length ? JSON.stringify(maxes) : '无（当前表不含流量缩放）');
    appendInfo('参考大气压 kPa(a)', meta.atm_defaulted ? '101.325（未填写，按标准大气压处理）' : String(config.atmospheric_pressure_kpa || '101.325'));

    // 设计温压逐行明细
    var designLog = meta.design_log || [];
    if (designLog.length) {
      appendRow([]);
      sheet.getCell(cursor, 1).value = '设计温压反查明细';
      sheet.mergeCells(cursor, 1, cursor, 7);
      var titleCell = sheet.getCell(cursor, 1);
      titleCell.font = { bold: true, name: '宋体', size: 10, color: { argb: 'FF214C66' } };
      titleCell.alignment = { vertical: 'middle' };
      sheet.getRow(cursor).height = 22;
      cursor++;

      appendRow(['仪表位号', '管线号', '反查结果', '说明']);
      var detailHeader = cursor - 1;
      sheet.mergeCells(detailHeader, 4, detailHeader, 7);
      for (var h = 1; h <= 7; h++) {
        var headCell = sheet.getRow(detailHeader).getCell(h);
        headCell.font = { bold: true, name: '宋体', size: 10, color: { argb: 'FF214C66' } };
        headCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEDF2F7' } };
        headCell.alignment = { vertical: 'middle', wrapText: true };
      }

      var statusLabel = { matched: '已匹配', ambiguous: '多行匹配，未填', unmatched: '无匹配，未填', invalid: '条件不足，未填' };
      designLog.forEach(function (item) {
        appendRow([item.tag, item.pipeline || '（空）', statusLabel[item.status] || item.status, item.note || '']);
        var detailRow = cursor - 1;
        sheet.mergeCells(detailRow, 4, detailRow, 7);
        sheet.getRow(detailRow).height = Math.max(18, estimateHeight(item.note, 130));
        for (var c = 1; c <= 7; c++) sheet.getRow(detailRow).getCell(c).alignment = { vertical: 'top', wrapText: true };
      });
    }

    sheet.views = [{ state: 'frozen', ySplit: 1 }];
    sheet.autoFilter = 'A1:G' + Math.max(1, rows.length + 1);
    Object.keys(WIDTHS).forEach(function (key) { sheet.getColumn(Number(key)).width = WIDTHS[key]; });

    var headerRow = sheet.getRow(1);
    for (var c = 1; c <= 7; c++) {
      var cell = headerRow.getCell(c);
      cell.font = { color: { argb: 'FFFFFFFF' }, bold: true, name: '宋体', size: 10 };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF214C66' } };
      cell.alignment = { vertical: 'middle', wrapText: true };
    }
    headerRow.height = 30;

    for (var r = 2; r <= rows.length + 1; r++) {
      for (var col = 1; col <= 7; col++) {
        sheet.getRow(r).getCell(col).alignment = { vertical: 'top', wrapText: true };
      }
      var row = rows[r - 2];
      var warnHeight = estimateHeight((row.warnings || []).join('；') || '无', WIDTHS[6]);
      var provHeight = estimateHeight((row.provenance || []).join('；'), WIDTHS[7]);
      sheet.getRow(r).height = Math.max(18, Math.min(180, Math.max(warnHeight, provHeight)));
    }
    return sheet;
  }

  G.generate = generate;
  G.valveValues = valveValues;
  G.addValidationSheet = addValidationSheet;

  CT.G = G;
})(window.CT);
