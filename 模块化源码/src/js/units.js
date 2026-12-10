/*!
 * units.js — 单位换算（含真实气体压缩因子 Z）、相态判定、下拉选项匹配
 * 命名空间 window.CT.U（常量也挂在同一对象上，供契约校验使用）
 */
window.CT = window.CT || {};
(function (CT) {
  'use strict';

  var U = {};
  var norm = CT.norm;

  var PRESSURE_SANITY_KPA = 100000;
  var NORMAL_PRESSURE_KPA = 101.325;
  var NORMAL_TEMPERATURE_K = 273.15;

  var TEMPERATURE_UNITS = {
    '°c': [1, 273.15], c: [1, 273.15], degc: [1, 273.15], degcelsius: [1, 273.15],
    celsius: [1, 273.15], '摄氏': [1, 273.15], '摄氏度': [1, 273.15],
    k: [1, 0], kelvin: [1, 0], '开': [1, 0], '开尔文': [1, 0],
    '°f': [5 / 9, 459.67 * 5 / 9], f: [5 / 9, 459.67 * 5 / 9],
    degf: [5 / 9, 459.67 * 5 / 9], fahrenheit: [5 / 9, 459.67 * 5 / 9], '华氏': [5 / 9, 459.67 * 5 / 9]
  };

  var PRESSURE_UNITS = {
    'kpa(a)': ['absolute', 1], kpaa: ['absolute', 1],
    'mpa(a)': ['absolute', 1000], mpaa: ['absolute', 1000],
    'bar(a)': ['absolute', 100], bara: ['absolute', 100],
    'pa(a)': ['absolute', 0.001], paa: ['absolute', 0.001],
    'psi(a)': ['absolute', 6.894757293168], psia: ['absolute', 6.894757293168],
    atm: ['absolute', 101.325], 'kgf/cm2': ['absolute', 98.0665],
    mmhg: ['absolute', 0.133322387415], torr: ['absolute', 0.133322387415],
    'kpa(g)': ['gauge', 1], kpag: ['gauge', 1],
    'mpa(g)': ['gauge', 1000], mpag: ['gauge', 1000],
    'bar(g)': ['gauge', 100], barg: ['gauge', 100],
    'pa(g)': ['gauge', 0.001], pag: ['gauge', 0.001],
    'psi(g)': ['gauge', 6.894757293168], psig: ['gauge', 6.894757293168]
  };

  var FLOW_UNITS = {
    'kg/h': ['mass', 1], 't/h': ['mass', 1000], 'kg/s': ['mass', 3600], 'kg/d': ['mass', 1 / 24],
    'lb/h': ['mass', 0.45359237],
    'm3/h': ['volume', 1], 'm3/s': ['volume', 3600], 'm3/d': ['volume', 1 / 24],
    'l/min': ['volume', 0.06], 'l/h': ['volume', 0.001],
    'nm3/h': ['normal_volume', 1], 'nm3/s': ['normal_volume', 3600], 'nm3/d': ['normal_volume', 1 / 24],
    'kmol/h': ['molar', 1], 'kmol/s': ['molar', 3600], 'mol/s': ['molar', 3.6], 'mol/h': ['molar', 0.001]
  };
  var FLOW_DIMENSION_PROPERTY = {
    mass: 'mass_flow', volume: 'volume_flow', normal_volume: 'volume_flow', molar: 'molar_flow'
  };
  var FLOW_DIMENSION_LABEL = {
    mass: '质量流量', volume: '工况体积流量', normal_volume: '标况体积流量', molar: '摩尔流量'
  };

  var DENSITY_UNITS = {
    'kg/m3': ['volume', 1], 'g/cm3': ['volume', 1000], 'lb/ft3': ['volume', 16.01846337396],
    'kg/nm3': ['normal_volume', 1], 'g/nm3': ['normal_volume', 0.001]
  };
  var DENSITY_DIMENSION_LABEL = { volume: '工况体积基准', normal_volume: '标况体积基准' };

  var STATE_OPTIONS = { gas: 'G', liquid: 'L', solid: 'S' };
  var MIXED_STATE_OPTIONS = { 'L/G': ['L/G', 'G/L'], 'G/S': ['G/S', 'S/G'], 'L/S': ['L/S', 'S/L'] };
  var PHASE_OPTION_CANDIDATES = {
    gas: ['G', '气相', '气', '气体'],
    liquid: ['L', '液相', '液', '液体'],
    solid: ['S', '固相', '固', '固体']
  };
  var FLOW_UNIT_BY_PHASE = { liquid: 'm3/h', solid: 't/h', gas: 'Nm3/h', steam: 'kg/h', mixed: 'kg/h' };
  var DENSITY_UNIT_BY_PHASE = { gas: 'kg/Nm3', steam: 'kg/m3', liquid: 'kg/m3', solid: 'kg/m3' };
  var STEAM_PHASE_MARKERS = ['蒸汽', '汽'];

  function numeric(prop, label) {
    if (!prop || prop.state !== 'value' || typeof prop.value !== 'number') throw new Error('缺少有效的' + label + '数值。');
    if (!Number.isFinite(prop.value)) throw new Error(label + '不是有限数值。');
    return prop.value;
  }

  function factorPair(config, key) {
    var node = config && config.factors && config.factors[key];
    var low = node ? Number(node.min) : NaN;
    var high = node ? Number(node.max) : NaN;
    if (!Number.isFinite(low) || !Number.isFinite(high)) throw new Error('请为' + key + '设置 Kmin 和 Kmax。');
    if (!(low > 0 && low <= 1 && high >= 1)) throw new Error(key + '系数需满足 0 < Kmin ≤ 1 ≤ Kmax。');
    return [low, high];
  }

  function temperatureToK(value, unit) {
    var info = TEMPERATURE_UNITS[norm(unit)];
    if (!info) throw new Error('不支持温度单位：' + (unit || '未标注'));
    return value * info[0] + info[1];
  }

  function temperatureFromK(value, unit) {
    var info = TEMPERATURE_UNITS[norm(unit)];
    if (!info) throw new Error('不支持温度单位：' + (unit || '未标注'));
    return (value - info[1]) / info[0];
  }

  function temperatureBounds(kelvin, low, high) {
    if (kelvin * low <= 0 || kelvin * high <= 0) {
      throw new Error('温度系数使热力学温度降到 0 K 以下（正常值 ' + kelvin.toFixed(2) + ' K），请核对 Kmin/Kmax。');
    }
    var normal = temperatureFromK(kelvin, CT.TEMPERATURE_TARGET_UNIT);
    var minimum = temperatureFromK(kelvin * low, CT.TEMPERATURE_TARGET_UNIT);
    var maximum = temperatureFromK(kelvin * high, CT.TEMPERATURE_TARGET_UNIT);
    if (!(minimum <= normal && normal <= maximum)) {
      throw new Error('温度极值顺序异常：' + minimum + ' / ' + normal + ' / ' + maximum + ' ℃，请核对 Kmin/Kmax。');
    }
    return [minimum, normal, maximum];
  }

  function pressureToKpaAbs(value, unit, atm) {
    var key = norm(unit);
    if (!key) throw new Error('来源压力缺少单位，按第一原则拒填（需明确标明绝压 (a) 或表压 (g)）。');
    if (!(key in PRESSURE_UNITS)) throw new Error('来源压力单位“' + unit + '”未标明绝压 (a) 或表压 (g) 或无法识别，按第一原则拒填。');
    var info = PRESSURE_UNITS[key];
    var kpa = value * info[1];
    if (info[0] === 'gauge') {
      if (atm === null || !Number.isFinite(atm) || atm <= 0) throw new Error('来源压力为表压，需要提供参考大气压才能换算为绝压。');
      kpa += atm;
    }
    return { kpa: kpa, key: key, assumed: false };
  }

  function pressureFromKpaAbs(value, unit, atm) {
    var key = norm(unit);
    if (!(key in PRESSURE_UNITS)) throw new Error('不支持压力单位：' + (unit || '未标注'));
    var info = PRESSURE_UNITS[key];
    if (info[0] === 'gauge') {
      if (atm === null || !Number.isFinite(atm) || atm <= 0) throw new Error('选择表压单位时，必须设置有效的参考大气压（kPa(a)）。');
      value -= atm;
    }
    return value / info[1];
  }

  function requireZ(compressibilityZ) {
    var z = (compressibilityZ === null || compressibilityZ === undefined) ? NaN : Number(compressibilityZ);
    if (!Number.isFinite(z) || z <= 0) {
      throw new Error('工况与标况体积/密度互转缺少有效气体压缩系数 Z，按第一原则拒填。');
    }
    return z;
  }

  function resolveCompressibility(stream, phase) {
    if (phase !== 'gas' || !stream || !stream.phase_properties || !stream.phase_properties.gas) {
      return { value: null, valid: false, prop: null };
    }
    var zProp = stream.phase_properties.gas.compressibility;
    if (zProp && zProp.state === 'value' && typeof zProp.value === 'number' && Number.isFinite(zProp.value) && zProp.value > 0) {
      return { value: zProp.value, valid: true, prop: zProp };
    }
    return { value: null, valid: false, prop: zProp || null };
  }

  function needsNormalVolumeConversion(unitsTable, sourceUnit, targetUnit) {
    var src = unitsTable[norm(sourceUnit)];
    var dst = unitsTable[norm(targetUnit)];
    if (!src || !dst || src[0] === dst[0]) return false;
    return [src[0], dst[0]].sort().join('|') === 'normal_volume|volume';
  }

  /**
   * 工况体积流量 → 标况体积流量（Nm3/h，0 ℃、101.325 kPa(a)，标况 Z_n ≈ 1）：
   * Q_n = Q_a × (P_a / P_n) × (T_n / T_a) / Z
   */
  function flowToNormal(value, unit, temperatureK, pressureKpaAbs, compressibilityZ) {
    var info = FLOW_UNITS[norm(unit)];
    if (!info) throw new Error('不支持的流量单位：' + (unit || '未标注'));
    if (info[0] === 'normal_volume') return value * info[1];
    if (!temperatureK || !pressureKpaAbs || temperatureK <= 0 || pressureKpaAbs <= 0) {
      throw new Error('工况体积与标况体积换算需要来源温度和绝对压力。');
    }
    var z = requireZ(compressibilityZ);
    return value * info[1] * (pressureKpaAbs / NORMAL_PRESSURE_KPA) * (NORMAL_TEMPERATURE_K / temperatureK) / z;
  }

  function convertFlow(value, sourceUnit, targetUnit, temperatureK, pressureKpaAbs, compressibilityZ) {
    var src = FLOW_UNITS[norm(sourceUnit)];
    var dst = FLOW_UNITS[norm(targetUnit)];
    if (!src || !dst) throw new Error('不支持流量单位转换：' + (sourceUnit || '未标注') + ' → ' + targetUnit);
    if (src[0] === dst[0]) return value * src[1] / dst[1];
    var kinds = [src[0], dst[0]].sort().join('|');
    if (kinds === 'normal_volume|volume') {
      var z = requireZ(compressibilityZ);
      var normal = flowToNormal(value, sourceUnit, temperatureK, pressureKpaAbs, z);
      if (dst[0] === 'normal_volume') return normal / dst[1];
      if (!temperatureK || !pressureKpaAbs || temperatureK <= 0 || pressureKpaAbs <= 0) {
        throw new Error('标况体积流量换算工况体积需要来源温度和绝对压力。');
      }
      return normal * (NORMAL_PRESSURE_KPA / pressureKpaAbs) * (temperatureK / NORMAL_TEMPERATURE_K) * z / dst[1];
    }
    throw new Error('目标单位 ' + targetUnit + '（' + FLOW_DIMENSION_LABEL[dst[0]] + '）与来源 ' + sourceUnit + '（' + FLOW_DIMENSION_LABEL[src[0]] + '）基准不同，不能直接换算。');
  }

  /**
   * 工况密度 → 标况密度（kg/Nm3，0 ℃、101.325 kPa(a)，标况 Z_n ≈ 1）：
   * ρ_n = ρ_a × (P_n / P_a) × (T_a / T_n) × Z
   */
  function densityToNormal(value, unit, temperatureK, pressureKpaAbs, compressibilityZ) {
    var info = DENSITY_UNITS[norm(unit)];
    if (!info) throw new Error('不支持的密度单位：' + (unit || '未标注'));
    if (info[0] === 'normal_volume') return value * info[1];
    if (!temperatureK || !pressureKpaAbs || temperatureK <= 0 || pressureKpaAbs <= 0) {
      throw new Error('工况密度与标况密度换算需要来源温度和绝对压力。');
    }
    var z = requireZ(compressibilityZ);
    return value * info[1] * (NORMAL_PRESSURE_KPA / pressureKpaAbs) * (temperatureK / NORMAL_TEMPERATURE_K) * z;
  }

  function convertDensity(value, sourceUnit, targetUnit, temperatureK, pressureKpaAbs, compressibilityZ) {
    var src = DENSITY_UNITS[norm(sourceUnit)];
    var dst = DENSITY_UNITS[norm(targetUnit)];
    if (!src || !dst) throw new Error('不支持密度单位转换：' + (sourceUnit || '未标注') + ' → ' + targetUnit);
    if (src[0] === dst[0]) return value * src[1] / dst[1];
    var kinds = [src[0], dst[0]].sort().join('|');
    if (kinds === 'normal_volume|volume') {
      var z = requireZ(compressibilityZ);
      var normal = densityToNormal(value, sourceUnit, temperatureK, pressureKpaAbs, z);
      if (dst[0] === 'normal_volume') return normal / dst[1];
      if (!temperatureK || !pressureKpaAbs || temperatureK <= 0 || pressureKpaAbs <= 0) {
        throw new Error('标况密度换算工况密度需要来源温度和绝对压力。');
      }
      return normal * (pressureKpaAbs / NORMAL_PRESSURE_KPA) * (NORMAL_TEMPERATURE_K / temperatureK) / z / dst[1];
    }
    throw new Error('目标密度单位 ' + targetUnit + '（' + DENSITY_DIMENSION_LABEL[dst[0]] + '）与来源 ' + sourceUnit + '（' + DENSITY_DIMENSION_LABEL[src[0]] + '）基准不同，不能直接换算。');
  }

  function phaseFor(stream) {
    var phase = norm(stream.phase);
    if (phase.indexOf('混合') >= 0 || phase.indexOf('mix') >= 0) return '';
    if (phase.indexOf('固') >= 0 || phase.indexOf('solid') >= 0) return 'solid';
    if (phase.indexOf('液') >= 0 || phase.indexOf('liquid') >= 0) return 'liquid';
    if (phase.indexOf('气') >= 0 || phase.indexOf('汽') >= 0 || phase.indexOf('gas') >= 0 || phase.indexOf('vapor') >= 0) return 'gas';
    return '';
  }

  function isSteam(stream) {
    var phase = norm(stream.phase);
    if (!phase) return false;
    return STEAM_PHASE_MARKERS.some(function (m) { return phase.indexOf(norm(m)) >= 0; });
  }

  function phaseFlowDimension(phase, steam) {
    if (phase === 'liquid') return 'volume';
    if (phase === 'solid') return 'mass';
    if (phase === 'gas') return steam ? 'mass' : 'normal_volume';
    return null;
  }

  function phaseDensityDimension(phase, steam) {
    if (phase === 'gas') return steam ? 'volume' : 'normal_volume';
    if (phase === 'liquid' || phase === 'solid') return 'volume';
    return null;
  }

  function phaseOrTotal(stream, phase, field) {
    if (phase && stream.phase_properties[phase]) {
      var candidate = stream.phase_properties[phase][field];
      if (candidate && candidate.state === 'value') return candidate;
    }
    return stream.properties[field] || null;
  }

  function pickOption(options, candidates) {
    if (!options || !options.length) return null;
    var normalized = options.map(function (o) { return [norm(o), o]; });
    for (var i = 0; i < candidates.length; i++) {
      var key = norm(candidates[i]);
      if (!key) continue;
      for (var j = 0; j < normalized.length; j++) if (normalized[j][0] === key) return normalized[j][1];
    }
    for (var a = 0; a < candidates.length; a++) {
      var k2 = norm(candidates[a]);
      if (!k2) continue;
      for (var b = 0; b < normalized.length; b++) if (normalized[b][0].indexOf(k2) >= 0) return normalized[b][1];
    }
    return null;
  }

  function pickPressureOption(options, targetUnit) {
    if (!options || !options.length || !targetUnit) return null;
    var exact = pickOption(options, [targetUnit]);
    if (exact) return exact;
    var targetInfo = PRESSURE_UNITS[norm(targetUnit)];
    if (!targetInfo) return null;
    for (var i = 0; i < options.length; i++) {
      var optInfo = PRESSURE_UNITS[norm(options[i])];
      if (optInfo && optInfo[0] === targetInfo[0] && Math.abs(optInfo[1] - targetInfo[1]) < 1e-9) {
        return options[i];
      }
    }
    return null;
  }

  function flowUnitFor(phase, steam, mixed, options) {
    var canonical;
    if (phase === 'liquid') canonical = FLOW_UNIT_BY_PHASE.liquid;
    else if (phase === 'solid') canonical = FLOW_UNIT_BY_PHASE.solid;
    else if (phase === 'gas') canonical = steam ? FLOW_UNIT_BY_PHASE.steam : FLOW_UNIT_BY_PHASE.gas;
    else if (mixed) canonical = FLOW_UNIT_BY_PHASE.mixed;
    else return null;
    if (options && options.length) {
      var matched = pickOption(options, [canonical]);
      if (matched) return matched;
    }
    return canonical;
  }

  function densityUnitFor(phase, steam, options) {
    var canonical;
    if (phase === 'gas') canonical = steam ? DENSITY_UNIT_BY_PHASE.steam : DENSITY_UNIT_BY_PHASE.gas;
    else if (phase === 'liquid' || phase === 'solid') canonical = DENSITY_UNIT_BY_PHASE[phase];
    else return null;
    if (options && options.length) {
      var matched = pickOption(options, [canonical]);
      if (matched) return matched;
    }
    return canonical;
  }

  function mixedStateOption(options, phaseText) {
    var text = norm(phaseText);
    if (text.indexOf('混合') < 0) return null;
    var hasGas = text.indexOf('气') >= 0 || text.indexOf('汽') >= 0;
    var hasLiquid = text.indexOf('液') >= 0;
    var hasSolid = text.indexOf('固') >= 0;
    var candidates;
    if (hasLiquid && hasGas) candidates = MIXED_STATE_OPTIONS['L/G'];
    else if (hasGas && hasSolid) candidates = MIXED_STATE_OPTIONS['G/S'];
    else if (hasLiquid && hasSolid) candidates = MIXED_STATE_OPTIONS['L/S'];
    else return null;
    if (options && options.length) {
      var matched = pickOption(options, candidates);
      if (matched) return matched;
    }
    return candidates[0];
  }

  function stateOptionFor(phase, phaseText, options) {
    if (phase) {
      var canonical = STATE_OPTIONS[phase];
      if (options && options.length) {
        var matched = pickOption(options, [canonical].concat(PHASE_OPTION_CANDIDATES[phase] || []));
        if (matched) return matched;
      }
      return canonical;
    }
    return mixedStateOption(options, phaseText);
  }

  U.TEMPERATURE_UNITS = TEMPERATURE_UNITS;
  U.PRESSURE_UNITS = PRESSURE_UNITS;
  U.FLOW_UNITS = FLOW_UNITS;
  U.DENSITY_UNITS = DENSITY_UNITS;
  U.FLOW_DIMENSION_PROPERTY = FLOW_DIMENSION_PROPERTY;
  U.FLOW_DIMENSION_LABEL = FLOW_DIMENSION_LABEL;
  U.PRESSURE_SANITY_KPA = PRESSURE_SANITY_KPA;
  U.NORMAL_PRESSURE_KPA = NORMAL_PRESSURE_KPA;
  U.NORMAL_TEMPERATURE_K = NORMAL_TEMPERATURE_K;
  U.numeric = numeric;
  U.factorPair = factorPair;
  U.temperatureToK = temperatureToK;
  U.temperatureFromK = temperatureFromK;
  U.temperatureBounds = temperatureBounds;
  U.pressureToKpaAbs = pressureToKpaAbs;
  U.pressureFromKpaAbs = pressureFromKpaAbs;
  U.resolveCompressibility = resolveCompressibility;
  U.needsNormalVolumeConversion = needsNormalVolumeConversion;
  U.flowToNormal = flowToNormal;
  U.convertFlow = convertFlow;
  U.densityToNormal = densityToNormal;
  U.convertDensity = convertDensity;
  U.phaseFor = phaseFor;
  U.isSteam = isSteam;
  U.phaseFlowDimension = phaseFlowDimension;
  U.phaseDensityDimension = phaseDensityDimension;
  U.phaseOrTotal = phaseOrTotal;
  U.pickOption = pickOption;
  U.pickPressureOption = pickPressureOption;
  U.flowUnitFor = flowUnitFor;
  U.densityUnitFor = densityUnitFor;
  U.stateOptionFor = stateOptionFor;

  CT.U = U;
})(window.CT);
