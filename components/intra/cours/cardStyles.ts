/* Styles des QCM (comme les modèles d'Anki) : le bocal en choisit un par projet, les étudiants le découvrent en séance.
   Chaque style ne définit que des variables et un décor : le contenu de la carte s'y adapte tout seul. */

export type CardStyle = 'suture' | 'nephron' | 'papier' | 'neon' | 'epure';
export const CARD_STYLES: { id: CardStyle; label: string; hint: string }[] = [
  { id: 'suture', label: 'Suture', hint: 'bleu nuit, ligne de suture' },
  { id: 'nephron', label: 'Néphron', hint: 'vert profond, cercles concentriques' },
  { id: 'papier', label: 'Papier', hint: 'cahier ligné, police à empattements' },
  { id: 'neon', label: 'Néon', hint: 'noir, néons rose et cyan' },
  { id: 'epure', label: 'Épuré', hint: 'comme le deck Anki « Intra · QCM entraînement » : fond clair, police système' },
];
export const styleOf = (s: string | null | undefined): CardStyle => (CARD_STYLES.some((c) => c.id === s) ? (s as CardStyle) : 'suture');

/** Polices des styles (Space Grotesk, Fraunces), chargées une fois. */
export const CARD_FONTS = '@import url("https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;700&family=Fraunces:opsz,wght@9..144,400;9..144,500;9..144,700&display=swap");';

export const CARD_CSS = `
.qc{--bg:#0B2540;--ink:#FFFFFF;--dim:#9DBDDC;--acc:#85B7EB;--line:#24486E;--opt:rgba(6,24,43,.55);--ok:#3FCF8E;--bad:#F09595;
  --qf:600 21px/1.45 'Space Grotesk',Inter,sans-serif;--bf:500 15px/1.5 Inter,sans-serif;--case:none;--glow:none;
  position:relative;background:var(--bg);color:var(--ink);clip-path:polygon(0 0,calc(100% - 28px) 0,100% 28px,100% 100%,28px 100%,0 calc(100% - 28px));overflow:hidden;box-sizing:border-box}
.qc.t-suture{--bg:linear-gradient(160deg,#1A416A,#0B2540 70%)}
.qc.t-nephron{--bg:radial-gradient(ellipse at 85% 0%,#127066,#082E2B 62%,#061B1A);--ink:#E8FFF8;--dim:#8FC9BE;--acc:#3FCF8E;--line:#1F5A52;--opt:rgba(0,20,18,.45);--qf:500 21px/1.45 Inter,sans-serif}
.qc.t-papier .corr.qtrap b{color:#9A5E0C}
.qc.t-papier{--bg:#F5EFE0;--ink:#2A2118;--dim:#7A6A55;--acc:#B4442C;--line:rgba(42,33,24,.22);--opt:rgba(42,33,24,.05);--ok:#2E8B57;--bad:#B4442C;--qf:500 22px/1.45 Fraunces,Georgia,serif;--bf:400 16px/1.55 Fraunces,Georgia,serif}
.qc.t-neon{--bg:#0A0614;--ink:#F7EEFF;--dim:#A99BC9;--acc:#FF4FD8;--line:#3A2560;--opt:rgba(255,79,216,.05);--ok:#5FF4FF;--bad:#FF4F7A;--qf:700 20px/1.45 'Space Grotesk',sans-serif;--glow:0 0 12px rgba(255,79,216,.75),0 0 30px rgba(255,79,216,.35)}
.qc .deco{position:absolute;pointer-events:none}
.qc.t-suture .deco{left:46px;right:46px;top:22px;height:10px;background:repeating-linear-gradient(90deg,transparent 0 10px,var(--acc) 10px 12px,transparent 12px 22px);opacity:.5;-webkit-mask:linear-gradient(90deg,transparent,#000 15%,#000 85%,transparent);mask:linear-gradient(90deg,transparent,#000 15%,#000 85%,transparent)}
.qc.t-suture .deco::after{content:"";position:absolute;left:0;right:0;top:4px;height:1px;background:var(--acc);opacity:.6}
.qc.t-nephron .deco{right:-30px;top:-30px;width:300px;height:300px;border-radius:50%;border:2px solid rgba(63,207,142,.25);box-shadow:inset 0 0 0 26px rgba(63,207,142,.04),0 0 0 26px rgba(63,207,142,.05),0 0 0 54px rgba(63,207,142,.03)}
.qc.t-papier{padding-left:84px!important}
.qc.t-papier .deco{inset:0;background:linear-gradient(90deg,transparent 58px,rgba(180,68,44,.45) 58px,rgba(180,68,44,.45) 60px,transparent 60px),repeating-linear-gradient(180deg,transparent 0 33px,rgba(42,33,24,.08) 33px 34px)}
.qc.t-neon .deco{inset:0;background:linear-gradient(rgba(95,244,255,.06) 1px,transparent 1px) 0 0/100% 26px,linear-gradient(90deg,rgba(95,244,255,.06) 1px,transparent 1px) 0 0/26px 100%;box-shadow:inset 0 0 0 1px rgba(255,79,216,.5),inset 0 0 40px rgba(255,79,216,.15)}
.qc .stem{position:relative;margin:0 0 20px;font:var(--qf);white-space:pre-line}
.qc .opts{position:relative;list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.qc .opt{all:unset;box-sizing:border-box;width:100%;display:grid;grid-template-columns:32px minmax(0,1fr) 24px;gap:14px;align-items:center;padding:12px 16px;background:var(--opt);border:1.5px solid var(--line);font:var(--bf);color:var(--ink);cursor:pointer;clip-path:polygon(0 0,calc(100% - 10px) 0,100% 10px,100% 100%,0 100%);transition:border-color .15s,opacity .3s}
.qc button.opt:hover:not(:disabled){border-color:var(--acc)}
.qc button.opt:focus-visible{outline:2px solid var(--acc);outline-offset:2px}
.qc .opt:disabled{cursor:default}
.qc .opt .L{width:30px;height:30px;display:flex;align-items:center;justify-content:center;font:700 13px 'JetBrains Mono',monospace;border:1.5px solid var(--line);color:var(--dim);transition:background .15s}
.qc .opt .mk{font-weight:700;text-align:center}
.qc .opt.pick{border-color:var(--acc);box-shadow:inset 3px 0 0 var(--acc)}.qc .opt.pick .L{background:var(--acc);border-color:var(--acc);color:#0B0B12}
.qc .opt.ok{border-color:var(--ok);box-shadow:inset 3px 0 0 var(--ok)}.qc .opt.ok .L{background:var(--ok);border-color:var(--ok);color:#0B0B12}.qc .opt.ok .mk{color:var(--ok)}
.qc .opt.bad{border-color:var(--bad);box-shadow:inset 3px 0 0 var(--bad)}.qc .opt.bad .L{background:var(--bad);border-color:var(--bad);color:#0B0B12}.qc .opt.bad .mk{color:var(--bad)}
.qc .opt.miss{border-color:var(--ok);border-style:dashed}.qc .opt.miss .mk{color:var(--acc)}
.qc .opt.dim{opacity:.45}
.qc .opt.empty{border-style:dashed;color:var(--dim);font-style:italic}
.qc .res{position:relative;display:flex;align-items:center;gap:14px;flex-wrap:wrap;margin-top:18px;padding-top:16px;border-top:1px solid var(--line)}
.qc .res b{font:700 12px 'JetBrains Mono',monospace;letter-spacing:.14em;text-transform:uppercase}
.qc .res b.y{color:var(--ok)}.qc .res b.m{color:#EF9F27}.qc .res b.n{color:var(--bad)}
.qc .res .nx{margin-left:auto;font:700 11px 'JetBrains Mono',monospace;letter-spacing:.1em;color:var(--dim);white-space:nowrap}
.qc .src{all:unset;position:relative;display:inline-flex;align-items:center;gap:8px;min-height:34px;padding:0 12px;border:1px solid var(--line);color:var(--ink);font:600 12px Inter,sans-serif;cursor:pointer}
.qc .src:hover{border-color:var(--acc)}.qc .src:focus-visible{outline:2px solid var(--acc)}
.qc .src i{font-style:normal;font:700 9px 'JetBrains Mono',monospace;padding:3px 5px;background:#F09595;color:#0B2540}
.qc .corr{position:relative;margin:12px 0 0;font:var(--bf);font-size:14px;color:var(--ink);opacity:.9;white-space:pre-line}
.qc .corr.qtrap{margin-top:14px;padding:10px 12px;border:1px solid rgba(239,159,39,.5);border-radius:8px;background:rgba(239,159,39,.1);color:var(--ink);opacity:1}
.qc .corr.qtrap b{color:#EF9F27}
.qc .peers{font:600 11px 'JetBrains Mono',monospace;color:var(--dim)}
.qc .qth{display:none}
/* Épuré : repris du deck Anki « Intra · QCM entraînement » (carte claire, police système, propositions encadrées) */
.qc.t-epure{--bg:#FFFFFF;--ink:#1C1C1E;--dim:#6B6B70;--acc:#2F6FD6;--line:rgba(136,136,136,.27);--opt:transparent;--ok:#2E9E5B;--bad:#D64545;
  --qf:700 17px/1.45 -apple-system,'Segoe UI',Roboto,sans-serif;--bf:400 16px/1.45 -apple-system,'Segoe UI',Roboto,sans-serif;clip-path:none;border-radius:12px}
.qc.t-epure .qth{display:block;position:relative;margin:0 0 6px;font:500 12px -apple-system,'Segoe UI',Roboto,sans-serif;letter-spacing:.1em;text-transform:uppercase;color:var(--ink);opacity:.6}
.qc.t-epure .stem{margin-bottom:12px}
.qc.t-epure .opts{gap:6px}
.qc.t-epure .opt{grid-template-columns:auto minmax(0,1fr) 20px;gap:8px;padding:8px 10px;border:1px solid var(--line);border-radius:8px;clip-path:none}
.qc.t-epure .opt .L{width:auto;height:auto;border:none;background:none!important;font:700 16px -apple-system,'Segoe UI',Roboto,sans-serif;text-transform:uppercase;color:var(--ink)!important}
.qc.t-epure .opt.pick{border-color:var(--acc);background:rgba(47,111,214,.08);box-shadow:none}
.qc.t-epure .opt.ok{border-color:var(--ok);background:rgba(46,158,91,.13);box-shadow:none}
.qc.t-epure .opt.bad{border-color:var(--bad);background:rgba(214,69,69,.1);box-shadow:none}
.qc.t-epure .opt.miss{border:1px dashed var(--ok)}
.qc.t-epure .res{border-top:1px solid var(--line)}
.qc.t-epure .src{border-radius:8px}
.qc.t-epure .corr{opacity:1}
.qc.t-epure .corr.qtrap{padding:10px;border:1px solid #E0A800;border-radius:8px;background:transparent}
.qc.t-epure .corr.qtrap b{color:#1C1C1E}
`;
