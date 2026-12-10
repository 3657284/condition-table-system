#!/usr/bin/env python3
"""
零依赖单文件打包脚本：将 src/ 与 vendor/ 组装为纯离线单文件 dist/工艺条件输出系统.html。
用法：python3 build.py
"""
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent
TEMPLATE_PATH = ROOT / 'src' / 'index.html'
OUTPUT_PATH = ROOT / 'dist' / '工艺条件输出系统.html'

REPLACEMENTS = [
    ('/* __INLINE_CSS__ */', ROOT / 'src' / 'styles' / 'main.css'),
    ('/* __INLINE_THEME_INIT__ */', ROOT / 'src' / 'js' / 'theme-init.js'),
    ('/* __INLINE_VENDOR_XLSX__ */', ROOT / 'vendor' / 'xlsx.min.js'),
    ('/* __INLINE_VENDOR_EXCELJS__ */', ROOT / 'vendor' / 'exceljs.min.js'),
    ('/* __INLINE_JS_CORE__ */', ROOT / 'src' / 'js' / 'core.js'),
    ('/* __INLINE_JS_UNITS__ */', ROOT / 'src' / 'js' / 'units.js'),
    ('/* __INLINE_JS_TEMPLATE__ */', ROOT / 'src' / 'js' / 'template.js'),
    ('/* __INLINE_JS_FLUID__ */', ROOT / 'src' / 'js' / 'fluid.js'),
    ('/* __INLINE_JS_GENERATE__ */', ROOT / 'src' / 'js' / 'generate.js'),
    ('/* __INLINE_JS_THEME__ */', ROOT / 'src' / 'js' / 'theme.js'),
    ('/* __INLINE_JS_UI__ */', ROOT / 'src' / 'js' / 'ui.js'),
]


def main() -> int:
    if not TEMPLATE_PATH.exists():
        print(f'错误：找不到模板文件 {TEMPLATE_PATH}', file=sys.stderr)
        return 1

    html = TEMPLATE_PATH.read_text(encoding='utf-8')
    for token, file_path in REPLACEMENTS:
        if token not in html:
            print(f'错误：模板中缺少占位符 {token}', file=sys.stderr)
            return 1
        if not file_path.exists():
            print(f'错误：找不到模块文件 {file_path}', file=sys.stderr)
            return 1
        content = file_path.read_text(encoding='utf-8').rstrip('\n')
        html = html.replace(token, content, 1)

    if '__INLINE_' in html:
        print('错误：构建产物中仍有未替换的占位符。', file=sys.stderr)
        return 1

    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_text(html, encoding='utf-8')
    size_kb = OUTPUT_PATH.stat().st_size / 1024
    print(f'构建完成：{OUTPUT_PATH} ({size_kb:.1f} KB)')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
