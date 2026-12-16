import excalifontUrl from 'excalifont/fonts/Excalifont-Regular.woff2?url';
import xiaolaiUrl from '@fontsource/xiaolai/files/xiaolai-chinese-simplified-400-normal.woff2?url';

// Excalidraw 官方组合：Excalifont（拉丁 / 符号）+ Xiaolai（CJK 回退）。
export const FONT_STACK =
  '"Excalifont", "Xiaolai", "Microsoft YaHei", "PingFang SC", "Segoe UI", sans-serif';

// 标准 TeX 风格：正文使用衬线字体，中文回退宋体，公式完全交给 MathJax。
export const TEX_FONT_STACK =
  '"Latin Modern Roman", "STIX Two Text", "Cambria", "Times New Roman", "Songti SC", "SimSun", "Noto Serif CJK SC", serif';

let fontsPromise = null;

export function ensureFonts() {
  if (fontsPromise) return fontsPromise;

  const defs = [
    ['Excalifont', excalifontUrl],
    ['Xiaolai', xiaolaiUrl],
  ];

  fontsPromise = Promise.all(
    defs.map(async ([family, url]) => {
      try {
        const face = new FontFace(family, `url("${url}") format("woff2")`, {
          style: 'normal',
          weight: '400',
          display: 'swap',
        });
        document.fonts.add(face);
        await face.load();
      } catch (err) {
        console.warn(`[TeXSketch] 字体 ${family} 加载失败，使用系统回退字体。`, err);
      }
    }),
  );

  return fontsPromise;
}
