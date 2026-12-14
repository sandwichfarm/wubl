import { BRAND, LINKS } from './brand.ts';
import type { ShellKind } from './detect.ts';

export interface NoticeModule {
  readonly name: string;
  readonly role?: 'instrument' | 'effect';
}

const ID = 'wubl-module-notice';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The notice's markup and styles, also used by screenshots and tests. */
export function renderWublNotice(module: NoticeModule, where: Exclude<ShellKind, 'wubl'>): string {
  const what = module.role === 'effect' ? 'an effect' : module.role === 'instrument' ? 'an instrument' : 'a module';
  const lead = where === 'standalone'
    ? 'It makes sound inside wubl, the music workstation. Load it there by its address.'
    : 'It makes sound inside wubl, the music workstation. This app can show it, but it can’t play it.';
  const [q, w, e, r] = BRAND.encoders;
  return `<style>
#${ID}{position:fixed;inset:0;z-index:2147483647;display:grid;place-items:center;overflow:auto;padding:16px;box-sizing:border-box;
  background:${BRAND.ground};color:${BRAND.text};font:14px/1.45 'Space Grotesk',ui-sans-serif,system-ui,-apple-system,'Segoe UI',sans-serif;
  -webkit-font-smoothing:antialiased;text-align:left}
#${ID} *{box-sizing:border-box;margin:0}
#${ID} .card{width:min(420px,100%);background:${BRAND.panel};border:1px solid ${BRAND.line2};padding:clamp(16px,5vw,28px)}
#${ID} .mark{display:flex;align-items:flex-end;justify-content:space-between;gap:12px}
#${ID} .word{font-weight:700;font-size:clamp(40px,14vw,72px);letter-spacing:-0.06em;line-height:.8;color:${BRAND.orange}}
#${ID} .enc{display:flex;gap:6px;padding-bottom:4px}
#${ID} .enc i{width:12px;height:12px;border-radius:50%;display:block}
#${ID} .label{margin-top:18px;font:600 11px/1 'JetBrains Mono',ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.12em;text-transform:uppercase;color:${BRAND.muted}}
#${ID} h1{margin-top:8px;font-size:clamp(18px,5vw,22px);font-weight:700;letter-spacing:-0.01em;line-height:1.2}
#${ID} h1 b{color:${BRAND.orange};font-weight:700}
#${ID} p{margin-top:8px;color:${BRAND.muted}}
#${ID} .row{display:flex;flex-wrap:wrap;gap:10px 16px;align-items:center;margin-top:20px}
#${ID} a{color:${BRAND.text};text-decoration:none}
#${ID} .go{background:${BRAND.orange};color:${BRAND.ground};font:700 12px/1 'JetBrains Mono',ui-monospace,monospace;letter-spacing:.12em;text-transform:uppercase;padding:12px 14px}
#${ID} .go:hover{background:${BRAND.text}}
#${ID} .more{font:12px/1 'JetBrains Mono',ui-monospace,monospace;color:${BRAND.muted};border-bottom:1px solid ${BRAND.line2};padding-bottom:3px}
#${ID} .more:hover{color:${BRAND.text}}
@media (max-height:380px){#${ID}{padding:8px}#${ID} .card{padding:14px 16px}#${ID} .word{font-size:40px}#${ID} .label{margin-top:10px}#${ID} p{margin-top:4px}#${ID} .row{margin-top:12px}#${ID} .go{padding:10px 12px}#${ID} .url{display:none}}
#${ID} .url{margin-top:16px;font:11px/1.4 'JetBrains Mono',ui-monospace,monospace;color:${BRAND.muted};user-select:all;-webkit-user-select:all}
</style>
<div class="card" role="note" aria-label="This is a wubl module">
  <div class="mark"><span class="word">wubl</span><span class="enc" aria-hidden="true"><i style="background:${q}"></i><i style="background:${w}"></i><i style="background:${e}"></i><i style="background:${r}"></i></span></div>
  <div class="label">wubl module · ${esc(what.replace(/^an? /, ''))}</div>
  <h1><b>${esc(module.name)}</b> is ${what} for wubl.</h1>
  <p>${lead}</p>
  <div class="row">
    <a class="go" href="${LINKS.home}" target="_blank" rel="noopener">Open wubl ↗</a>
    <a class="more" href="${LINKS.modules}" target="_blank" rel="noopener">What is a wubl module?</a>
  </div>
  <div class="url">${LINKS.home.replace('https://', '')}</div>
</div>`;
}

/** Show the notice over the module's frame. Idempotent. */
export function showWublNotice(module: NoticeModule, where: Exclude<ShellKind, 'wubl'>): void {
  if (typeof document === 'undefined') return;
  const mount = () => {
    let el = document.getElementById(ID);
    if (!el) {
      el = document.createElement('div');
      el.id = ID;
      (document.body ?? document.documentElement).append(el);
    }
    el.innerHTML = renderWublNotice(module, where);
  };
  if (document.body) mount();
  else document.addEventListener('DOMContentLoaded', mount, { once: true });
}

export function hideWublNotice(): void {
  if (typeof document === 'undefined') return;
  document.getElementById(ID)?.remove();
}
