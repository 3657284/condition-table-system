# 工艺条件输出系统（模块化工程版）

纯前端、纯本地离线运行的化工工艺-仪表条件表生成工具。源码按职责拆分为独立模块，并通过 `build.py` 打包为单个可直接双击打开的离线 HTML 文件（`dist/工艺条件输出系统.html`）。

## 目录结构

```text
.
├── build.py                      # 零依赖打包脚本（Python 3）
├── dist/
│   └── 工艺条件输出系统.html       # 打包生成的离线单文件
├── src/
│   ├── index.html                # 页面结构与帮助文档
│   ├── styles/main.css           # 样式表（含浅色/深色主题）
│   └── js/
│       ├── theme-init.js         # 首屏防闪烁主题初始化
│       ├── core.js               # 模板列定义、物流号规范化、物料平衡表解析与契约校验
│       ├── units.js              # 单位换算（含真实气体压缩系数 Z）、相态判定、下拉项匹配
│       ├── template.js           # 多工作表模板扫描、解析、数据验证读取与位号映射
│       ├── fluid.js              # 流体一览表表头锚点校验、范围解析与设计温压反查
│       ├── generate.js           # 主生成流程（温度/压力/流量/控制阀）与「生成校验」页
│       ├── theme.js              # 主题切换交互
│       └── ui.js                 # 页面交互、多工作表切换、筛选与表单校验联动
├── vendor/
│   ├── xlsx.min.js               # SheetJS（读取 .xls/.xlsx）
│   └── exceljs.min.js            # ExcelJS（保留样式/合并/数据验证写入 .xlsx）
└── tests/
    └── test_core.js              # Node.js 自动化回归测试脚本
```

## 构建与测试

```bash
# 重新打包离线单文件
python3 build.py

# 运行核心回归测试（需 Node.js >= 18）
node tests/test_core.js
```
