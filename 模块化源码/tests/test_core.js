'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

// 在主 Realm 加载浏览器模块，避免隔离 VM Context 导致 ExcelJS 异步迭代器异常
global.window = global;
global.self = global;

const ROOT = path.resolve(__dirname, '..');
const SCRIPTS = [
  'vendor/xlsx.min.js',
  'vendor/exceljs.min.js',
  'src/js/core.js',
  'src/js/units.js',
  'src/js/template.js',
  'src/js/fluid.js',
  'src/js/generate.js'
];

for (const rel of SCRIPTS) {
  const full = path.join(ROOT, rel);
  const code = fs.readFileSync(full, 'utf8');
  vm.runInThisContext(code, { filename: rel });
}

const CT = global.window.CT;
const REVIEW_DIR = path.resolve(ROOT, '..', 'review_src');
const BALANCE_FILE = path.join(REVIEW_DIR, '物料平衡表模板.xls');
const TEMPLATE_FILE = path.join(REVIEW_DIR, '工艺-仪表条件表模版.xlsx');

function toArrayBuffer(buf) {
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

function makeFluidWorkbookBuffer(options) {
  const wb = XLSX.utils.book_new();
  const rows = [];
  if (options && options.missingGrade) {
    rows.push(['', '介质代号', '工作温度', '工作压力', '设计温度', '设计压力']);
    rows.push(['', 'SG', '40', '1.5', '-20~200', '-0.1~1.6']);
  } else {
    // 故意平移列号以验证动态表头锚点识别（不依赖旧版硬编码列索引）
    rows.push(['项目流体一览表']);
    rows.push(['序号', '介质代号', '介质名称', '工作温度', '工作压力', '设计温度', '设计压力', '管道等级']);
    rows.push(['', '', '', '℃', 'MPaG', '℃', 'MPaG', '']);
    rows.push(['1', 'SG', '合成气', '20~80', '0.5~2.0', '-20~200', '-0.1~1.6', 'A1B']);
    rows.push(['2', 'STM', '中压蒸汽', '150~350', '0.5~3.0', '400', 'FV~3.5', 'B2C']);
  }
  const ws = XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, '管道材料一览表');
  const out = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  return toArrayBuffer(out);
}

async function makePopulatedTemplateBuffer(sheetName, testRows) {
  const raw = fs.readFileSync(TEMPLATE_FILE);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(toArrayBuffer(raw));
  const ws = book.getWorksheet(sheetName);
  assert(ws, '找不到测试工作表: ' + sheetName);
  const specBySheet = {
    '温度': { kind: 'temperature', firstData: 7 },
    '压力': { kind: 'pressure', firstData: 8 },
    '流量': { kind: 'flow', firstData: 8 },
    '控制阀': { kind: 'valve', firstData: 8 }
  };
  const info = specBySheet[sheetName];
  const cols = CT.TEMPLATE_KINDS[info.kind].columns;
  testRows.forEach((item, idx) => {
    const r = info.firstData + idx;
    ws.getCell(r, cols.tag).value = item.tag;
    if (item.pipeline !== undefined && cols.pipeline) ws.getCell(r, cols.pipeline).value = item.pipeline;
    if (item.stream_id !== undefined) ws.getCell(r, cols.stream_id).value = item.stream_id;
    if (item.keep_medium !== undefined && cols.medium) ws.getCell(r, cols.medium).value = item.keep_medium;
  });
  const out = await book.xlsx.writeBuffer();
  return toArrayBuffer(Buffer.from(out));
}

async function runTests() {
  let passed = 0;
  function ok(name) {
    passed++;
    console.log('  [PASS]', name);
  }

  console.log('1. 物料平衡表解析与基础口径检查');
  const balanceBuf = toArrayBuffer(fs.readFileSync(BALANCE_FILE));
  const parsed = CT.parseMaterialBalance(balanceBuf);
  assert.strictEqual(parsed.streams.length, 148, '应解析出 148 条物流');
  assert.strictEqual(CT.validateBalanceContract(parsed, CT.U).length, 0, '真实物料平衡表应无契约错误');
  const s1103 = parsed.unique_streams['1103'][0];
  assert(s1103, '应存在物流 1103');
  assert.strictEqual(CT.U.phaseFor(s1103), 'gas');
  assert(Math.abs(s1103.phase_properties.gas.compressibility.value - 0.923357) < 1e-5, '1103 压缩因子 Z 应为 0.923357');
  const s1205 = parsed.unique_streams['1205'][0];
  assert(s1205, '应存在物流 1205');
  assert.strictEqual(CT.U.isSteam(s1205), true, '汽相（气化剂）应保持按蒸汽口径计算');
  assert(parsed.unique_streams['0404'], '前导零物流号 0404 应保留前导零');
  ok('解析 148 条物流、压缩因子 Z、汽相蒸汽口径与前导零物流号');

  console.log('2. 多工作表模板扫描与解析检查');
  const tplRaw = toArrayBuffer(fs.readFileSync(TEMPLATE_FILE));
  const tplBook = new ExcelJS.Workbook();
  await tplBook.xlsx.load(tplRaw);
  const scan = CT.T.scanTemplateSheets(tplBook);
  assert.deepStrictEqual(
    scan.candidates.map(c => c.name),
    ['温度', '压力', '流量', '控制阀'],
    '应识别全部 4 个受支持工作表'
  );
  assert.deepStrictEqual(
    scan.unsupported.map(u => u.name),
    ['压差', '物位', '分析条件表'],
    '应明确跳过压差/物位/分析三个工作表'
  );
  const valveTpl = CT.T.parseTemplate(tplBook, 'valve');
  assert.strictEqual(valveTpl.sheet.name, '控制阀');
  assert.strictEqual(valveTpl.first_data_row, 8);
  const valvePUnits = CT.T.pressureUnitOptions(valveTpl);
  assert(valvePUnits.length > 0, '控制阀应读取第 31 列压力单位选项');
  const tempTpl = CT.T.parseTemplate(tplBook, null, '温度');
  assert.strictEqual(tempTpl.kind, 'temperature');
  assert.strictEqual(tempTpl.first_data_row, 7);
  ok('多工作表合集全部 4 类表识别、3 类不支持表跳过及控制阀压力单位列修复');

  console.log('3. 真实气体压缩因子 Z 换算公式检查');
  const tK = 40 + 273.15;
  const pAbs = 1500 + 101.325;
  const z = 0.923357;
  const qa = 100;
  const qnReal = CT.U.convertFlow(qa, 'm3/h', 'Nm3/h', tK, pAbs, z);
  const qnExpected = qa * (pAbs / 101.325) * (273.15 / tK) / z;
  assert(Math.abs(qnReal - qnExpected) < 1e-9, '工况→标况流量公式应除以 Z');
  const qaBack = CT.U.convertFlow(qnReal, 'Nm3/h', 'm3/h', tK, pAbs, z);
  assert(Math.abs(qaBack - qa) < 1e-9, '流量工况↔标况往返换算应闭环');

  const rhoA = 12.5;
  const rhoNReal = CT.U.convertDensity(rhoA, 'kg/m3', 'kg/Nm3', tK, pAbs, z);
  const rhoNExpected = rhoA * (101.325 / pAbs) * (tK / 273.15) * z;
  assert(Math.abs(rhoNReal - rhoNExpected) < 1e-9, '工况→标况密度公式应乘以 Z');
  const rhoABack = CT.U.convertDensity(rhoNReal, 'kg/Nm3', 'kg/m3', tK, pAbs, z);
  assert(Math.abs(rhoABack - rhoA) < 1e-9, '密度工况↔标况往返换算应闭环');
  ok('真实气体工况↔标况流量与密度公式及往返闭环精度');

  console.log('3.5 第一原则零假设拒填校验（裸压力单位 / 缺Z / 缺温密单位 / 温压取原值）');
  assert.throws(() => CT.U.pressureToKpaAbs(1.5, 'MPa', 101.325), /未标明绝压.*拒填/, '裸 MPa 必须拒填');
  assert.throws(() => CT.U.pressureToKpaAbs(1.5, '', 101.325), /缺少单位.*拒填/, '压力缺单位必须拒填');
  assert.throws(() => CT.U.convertFlow(100, 'm3/h', 'Nm3/h', tK, pAbs, null), /缺少有效气体压缩系数 Z.*拒填/, '工况↔标况流量缺Z必须拒填');
  assert.throws(() => CT.U.convertDensity(12.5, 'kg/m3', 'kg/Nm3', tK, pAbs, null), /缺少有效气体压缩系数 Z.*拒填/, '工况↔标况密度缺Z必须拒填');
  ok('第一原则单元测试：裸压力单位、压力缺单位、工况/标况缺Z 均严格拒填');

  console.log('4. 流体一览表表头锚点校验与范围解析检查');
  const badFluidBuf = makeFluidWorkbookBuffer({ missingGrade: true });
  assert.throws(
    () => CT.F.readFluidTable(badFluidBuf),
    /表头锚点校验失败.*管道等级/,
    '缺少必需表头锚点时必须抛出明确阻断错误'
  );
  const goodFluidBuf = makeFluidWorkbookBuffer({});
  const fluidParsed = CT.F.readFluidTable(goodFluidBuf);
  assert.strictEqual(fluidParsed.entries.length, 2);
  assert.strictEqual(fluidParsed.entries[0].design_pressure_min, -0.1);
  assert.strictEqual(fluidParsed.entries[0].design_pressure_max, 1.6);
  assert.strictEqual(fluidParsed.entries[0].design_temperature_min, -20);
  assert.strictEqual(fluidParsed.entries[0].design_temperature_max, 200);
  assert.strictEqual(fluidParsed.entries[1].design_pressure_min, -0.1, 'FV 应解析为 -0.1');
  assert.strictEqual(fluidParsed.entries[1].design_pressure_max, 3.5);
  const resolvedSeg = CT.F.resolvePipelineCodes('DN200-SG-0404-B1B', ['N2', 'SG', 'MS'], ['B1A', 'B1B']);
  assert.strictEqual(resolvedSeg.media, 'SG', 'DN200 不得误命中介质代号 N2');
  assert.strictEqual(resolvedSeg.grade, 'B1B');

  // 测试斜杠与带单位解析、kPaG 单位自动折算、以及物理底线拦截（设计压力低于操作压力）
  const slashP = CT.F.fluidDesignValue('FV/1.6');
  assert.strictEqual(slashP.min, -0.1);
  assert.strictEqual(slashP.max, 1.6);
  const unitT = CT.F.fluidDesignValue('-20/200℃');
  assert.strictEqual(unitT.min, -20);
  assert.strictEqual(unitT.max, 200);

  const wbKpa = XLSX.utils.book_new();
  const wsKpa = XLSX.utils.aoa_to_sheet([
    ['流体表（kPaG 单位测试）'],
    ['介质代号', '工作温度', '工作压力', '设计温度', '设计压力', '管道等级'],
    ['', '℃', 'kPaG', '℃', 'kPaG', ''],
    ['LP', '20~60', '200~500', '-20/120℃', 'FV/800', 'L1A'],
    ['BAD', '20~60', '1400~1600', '100', '1200', 'E1A']
  ]);
  XLSX.utils.book_append_sheet(wbKpa, wsKpa, '管道材料');
  const kpaBuf = toArrayBuffer(XLSX.write(wbKpa, { type: 'buffer', bookType: 'xlsx' }));
  const kpaTable = CT.F.readFluidTable(kpaBuf);
  const lpRes = CT.F.designLookup('DN100-LP-01-L1A', 40, 0.35, kpaTable.entries, ['LP', 'BAD'], ['L1A', 'E1A'], 101.325);
  assert.strictEqual(lpRes.status, 'matched', 'kPaG 流体表应正确折算并匹配 0.35 MPaG');
  assert.strictEqual(lpRes.values.design_pressure_min, -0.1, 'FV 在 kPaG 表中仍应为 -0.1 MPaG');
  assert(Math.abs(lpRes.values.design_pressure_max - 0.8) < 1e-9, '800 kPaG 应折算为 0.8 MPaG');

  const badGuard = CT.F.designLookup('DN100-BAD-01-E1A', 40, 1.5, kpaTable.entries, ['LP', 'BAD'], ['L1A', 'E1A'], 101.325);
  assert.strictEqual(badGuard.status, 'invalid', '设计压力(1.2 MPaG)低于操作压力(1.5 MPaG)必须物理拦截拒填');
  assert.deepStrictEqual(badGuard.values, {});
  assert(/物理底线拦截/.test(badGuard.note));
  ok('流体一览表动态锚点、kPaG折算、斜杠/带单位解析、分段防误撞与物理底线拦截');

  console.log('5. 端到端生成验证（温度 / 压力 / 流量 / 控制阀）');
  const cfg = {
    units: { pressure: 'MPa(g)' },
    atmospheric_pressure_kpa: 101.325,
    factors: {
      flow: { min: 0.1, max: 1.1 }
    }
  };

  // 5.1 温度表（不上传流体表：验证 design_pressure_unit 不被误写 + 空物流号吹扫管线原样保留）
  const tempPopBuf = await makePopulatedTemplateBuffer('温度', [
    { tag: 'TT-1103', pipeline: 'SG-100-A1B', stream_id: '1103' },
    { tag: 'TT-PURGE', pipeline: 'N2-25-A1B', stream_id: '', keep_medium: '氮气吹扫（手工保留）' }
  ]);
  const tempRes = await CT.G.generate(balanceBuf, tempPopBuf, cfg, { sheetName: '温度' });
  const tempOut = new ExcelJS.Workbook();
  await tempOut.xlsx.load(tempRes.buffer);
  const tempWs = tempOut.getWorksheet('温度');
  assert.strictEqual(tempWs.getCell(7, 27).value, null, '未传流体表时，温度表设计压力单位（第27列）必须保持为空');
  assert.strictEqual(tempWs.getCell(8, 2).value, 'TT-PURGE', '无物流号吹扫行位号应保留');
  assert.strictEqual(tempWs.getCell(8, CT.TEMPLATE_KINDS.temperature.columns.medium).value, '氮气吹扫（手工保留）', '无物流号吹扫行原内容必须原样保留');
  assert(tempRes.skipped.some(s => s.instrument_tag === 'TT-PURGE' && s.reason.includes('保留原行未改动')), '应记录空物流号行原样保留');
  ok('温度表：未传流体表不误写设计压力单位、无物流号吹扫行原样保留');

  // 5.2 流量表（上传流体表：验证 1103 真实气体 Z、1205 汽相按蒸汽、范围设计温压写入）
  const flowPopBuf = await makePopulatedTemplateBuffer('流量', [
    { tag: 'FT-1103', pipeline: 'SG-100-A1B', stream_id: '1103' },
    { tag: 'FT-1205', pipeline: 'STM-150-B2C', stream_id: '1205' },
    { tag: 'FT-PURGE', pipeline: 'N2-25-A1B', stream_id: '', keep_medium: '循环分支吹扫' },
    { tag: 'FT-1407', pipeline: 'SG-150-A1B', stream_id: '1407' },
    { tag: 'FT-1303', pipeline: 'SLG-200-A1B', stream_id: '1303' }
  ]);
  const flowRes = await CT.G.generate(balanceBuf, flowPopBuf, cfg, {
    sheetName: '流量',
    fluidBuffer: goodFluidBuf,
    fluidName: '测试流体一览表.xlsx'
  });
  const flowOut = new ExcelJS.Workbook();
  await flowOut.xlsx.load(flowRes.buffer);
  const flowWs = flowOut.getWorksheet('流量');
  // 验证 1103 真实气体标况密度与流量
  const src1103Rho = s1103.phase_properties.gas.density.value;
  const src1103T = s1103.properties.temperature.value + 273.15;
  const src1103P = CT.U.pressureToKpaAbs(s1103.properties.pressure.value, s1103.properties.pressure.unit, 101.325).kpa;
  const exp1103RhoN = CT.U.convertDensity(src1103Rho, s1103.phase_properties.gas.density.unit, 'kg/Nm3', src1103T, src1103P, s1103.phase_properties.gas.compressibility.value);
  assert(Math.abs(flowWs.getCell(8, 21).value - exp1103RhoN) < 1e-6, '流量表 1103 标况密度应按真实气体 Z 计算');
  const fc = CT.TEMPLATE_KINDS.flow.columns;
  assert.strictEqual(flowWs.getCell(8, fc.design_pressure_min).value, -0.1, '流量表 1103 最小设计压力应写入 -0.1');
  assert.strictEqual(flowWs.getCell(8, fc.design_pressure_max).value, 1.6, '流量表 1103 最大设计压力应写入 1.6');
  assert.strictEqual(flowWs.getCell(8, fc.design_temperature_min).value, -20, '流量表 1103 最小设计温度应写入 -20');
  assert.strictEqual(flowWs.getCell(8, fc.design_temperature_max).value, 200, '流量表 1103 最大设计温度应写入 200');
  // 流量表无独立设计压力单位列，再对压力表验证匹配流体表时正确写入设计压力单位
  const pressPopBuf = await makePopulatedTemplateBuffer('压力', [{ tag: 'PT-1103', pipeline: 'SG-100-A1B', stream_id: '1103' }]);
  const pressRes = await CT.G.generate(balanceBuf, pressPopBuf, cfg, { sheetName: '压力', fluidBuffer: goodFluidBuf, fluidName: '测试流体一览表.xlsx' });
  const pressOut = new ExcelJS.Workbook();
  await pressOut.xlsx.load(pressRes.buffer);
  const pc = CT.TEMPLATE_KINDS.pressure.columns;
  assert(pressOut.getWorksheet('压力').getCell(8, pc.design_pressure_unit).value, '压力表匹配流体表后应写入设计压力单位');
  // 验证 1205 汽相按蒸汽（kg/h, kg/m3）
  assert.strictEqual(flowWs.getCell(9, 20).value, 'kg/h', '1205 汽相流量单位应为 kg/h');
  assert.strictEqual(flowWs.getCell(9, 23).value, 'kg/m3', '1205 汽相密度单位应为 kg/m3');
  // 验证吹扫行保留
  assert.strictEqual(flowWs.getCell(10, CT.TEMPLATE_KINDS.flow.columns.medium).value, '循环分支吹扫', '流量表无物流号行原内容必须原样保留');
  // 验证温压 min=nor=max（不缩放）与流量 0.1/1.1 缩放
  assert.strictEqual(flowWs.getCell(8, fc.temperature_min).value, flowWs.getCell(8, fc.temperature_normal).value, '温度最小值应等于正常值');
  assert.strictEqual(flowWs.getCell(8, fc.temperature_max).value, flowWs.getCell(8, fc.temperature_normal).value, '温度最大值应等于正常值');
  assert.strictEqual(flowWs.getCell(8, fc.pressure_min).value, flowWs.getCell(8, fc.pressure_normal).value, '压力最小值应等于正常值');
  assert.strictEqual(flowWs.getCell(8, fc.pressure_max).value, flowWs.getCell(8, fc.pressure_normal).value, '压力最大值应等于正常值');
  assert(Math.abs(flowWs.getCell(8, fc.flow_min).value - flowWs.getCell(8, fc.flow_normal).value * 0.1) < 1e-6, '流量最小值应为 0.1 倍正常值');
  assert(Math.abs(flowWs.getCell(8, fc.flow_max).value - flowWs.getCell(8, fc.flow_normal).value * 1.1) < 1e-6, '流量最大值应为 1.1 倍正常值');
  // 验证 1407（缺Z气相）按第一原则拒填流量与密度（留空）
  assert.strictEqual(flowWs.getCell(11, fc.flow_normal).value, null, '缺Z气相 1407 标况流量必须按第一原则留空拒填');
  assert.strictEqual(flowWs.getCell(11, fc.density_min).value, null, '缺Z气相 1407 标况密度必须按第一原则留空拒填');
  // 验证 1303（0 MPaG 常压渣）最小/正常/最大压力均为 0，不出现负表压
  assert.strictEqual(flowWs.getCell(12, fc.pressure_min).value, 0, '常压 0 MPaG 最小压力应为 0（不产生负表压）');
  assert.strictEqual(flowWs.getCell(12, fc.pressure_max).value, 0, '常压 0 MPaG 最大压力应为 0');
  ok('流量表：温压取原值、流量0.1/1.1缩放、缺Z严格拒填、常压不产生负表压与空物流号保留');

  // 5.3 控制阀表（验证生成校验页不再缺失流量/密度单位匹配，且真实气体 Z 生效）
  const valvePopBuf = await makePopulatedTemplateBuffer('控制阀', [
    { tag: 'FV-1103', pipeline: 'SG-100-A1B', stream_id: '1103' },
    { tag: 'FV-1205', pipeline: 'STM-150-B2C', stream_id: '1205' }
  ]);
  const valveRes = await CT.G.generate(balanceBuf, valvePopBuf, cfg, { sheetName: '控制阀' });
  const valveOut = new ExcelJS.Workbook();
  await valveOut.xlsx.load(valveRes.buffer);
  const checkWs = valveOut.getWorksheet('生成校验_控制阀') || valveOut.getWorksheet('生成校验');
  let flowUnitMatchText = '';
  let densityUnitMatchText = '';
  checkWs.eachRow(row => {
    const label = String(row.getCell(1).value || '');
    if (label === '流量单位匹配') flowUnitMatchText = String(row.getCell(2).value || '');
    if (label === '密度单位匹配') densityUnitMatchText = String(row.getCell(2).value || '');
  });
  assert(flowUnitMatchText.includes('Nm3/h') && flowUnitMatchText.includes('kg/h'), '控制阀校验页应正确记录流量单位匹配: ' + flowUnitMatchText);
  assert(densityUnitMatchText.includes('kg/Nm3') && densityUnitMatchText.includes('kg/m3'), '控制阀校验页应正确记录密度单位匹配: ' + densityUnitMatchText);
  ok('控制阀表：校验页流量/密度单位统计修复与真实气体 Z 换算');

  // 保存一份生成结果供 Python openpyxl 交叉检验文件完整性
  fs.writeFileSync(path.join(ROOT, 'tests', '_tmp_flow_out.xlsx'), Buffer.from(flowRes.buffer));
  fs.writeFileSync(path.join(ROOT, 'tests', '_tmp_valve_out.xlsx'), Buffer.from(valveRes.buffer));

  console.log(`\n全部 ${passed} 项核心测试通过！`);
}

runTests().catch(err => {
  console.error('测试失败:', err);
  process.exit(1);
});
