/**
 * Makes the Tailwind v4 output usable on older Chromium-based browsers
 * (older Samsung Internet, old Android WebViews, smart-TV browsers).
 *
 * Tailwind v4 targets Chrome 111+. Older engines:
 *  - drop everything inside `@layer` (Chrome < 99)  -> page looks unstyled
 *  - ignore oklch() colours (Chrome < 111)
 *  - ignore the `translate` / `scale` / `rotate` properties (Chrome < 104)
 *  - ignore dvh/svh units (Chrome < 108)
 *
 * This runs on the final CSS bundle only (production build), so modern
 * browsers keep exactly the same rules; legacy fallbacks are added beside them.
 */
import type { Plugin } from 'vite';
import postcss, { type Plugin as PostcssPlugin, type Rule } from 'postcss';
import cascadeLayers from '@csstools/postcss-cascade-layers';
import oklab from '@csstools/postcss-oklab-function';

const TRANSFORM_PROPS = new Set(['translate', 'scale', 'rotate']);

/** `translate: a b` etc. -> `@supports not (translate: 0) { transform: ... }` */
const individualTransforms: PostcssPlugin = {
  postcssPlugin: 'lanflix-individual-transforms',
  OnceExit(root) {
    const rules: Rule[] = [];
    root.walkRules((rule) => {
      if (rule.nodes?.some((n) => n.type === 'decl' && TRANSFORM_PROPS.has(n.prop))) rules.push(rule);
    });
    for (const rule of rules) {
      const fallback = postcss.atRule({ name: 'supports', params: 'not (translate: 0)' });
      fallback.append(
        rule.clone({
          nodes: [
            postcss.decl({
              prop: 'transform',
              value:
                'translate(var(--tw-translate-x, 0), var(--tw-translate-y, 0)) rotate(var(--tw-rotate, 0deg)) scale(var(--tw-scale-x, 1), var(--tw-scale-y, 1))',
            }),
          ],
        }),
      );
      // keep the fallback inside the same @media/@supports wrapper as the rule
      rule.after(fallback);
    }
  },
};

/** `100dvh` -> add a `100vh` declaration before it. */
const viewportUnits: PostcssPlugin = {
  postcssPlugin: 'lanflix-viewport-units',
  Declaration(decl) {
    if (!/\d(d|s|l)vh\b/.test(decl.value)) return;
    const prev = decl.prev();
    const fallbackValue = decl.value.replace(/(\d)(d|s|l)vh\b/g, '$1vh');
    if (prev?.type === 'decl' && prev.prop === decl.prop && prev.value === fallbackValue) return;
    decl.cloneBefore({ value: fallbackValue });
  },
};

/** oklch() inside custom properties can't get a side-by-side fallback, so convert it to rgb. */
const varColors: PostcssPlugin = {
  postcssPlugin: 'lanflix-var-colors',
  Declaration(decl) {
    if (!decl.prop.startsWith('--') || !/okl(ch|ab)\(/i.test(decl.value)) return;
    const out = postcss([oklab({ preserve: false })]).process(`a{color:${decl.value}}`, {
      from: undefined,
    }).css;
    const m = /color:(.*)}/s.exec(out);
    if (m) decl.value = m[1].trim();
  },
};

export function legacyCss(): Plugin {
  const processor = postcss([
    cascadeLayers(),
    varColors,
    oklab({ preserve: true }),
    individualTransforms,
    viewportUnits,
  ]);
  return {
    name: 'lanflix-legacy-css',
    apply: 'build',
    enforce: 'post',
    async generateBundle(_opts, bundle) {
      for (const file of Object.values(bundle)) {
        if (file.type !== 'asset' || !file.fileName.endsWith('.css')) continue;
        const css = typeof file.source === 'string' ? file.source : new TextDecoder().decode(file.source);
        const result = await processor.process(css, { from: undefined });
        file.source = result.css;
      }
    },
  };
}
