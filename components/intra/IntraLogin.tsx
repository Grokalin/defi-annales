'use client';
import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import Starfield from './Starfield';
import { useMouseVars } from './useMouseVars';

const DOMAIN = 'etu.u-paris.fr';

// Même règle que la base (make_pseudo) : 1re lettre du prénom + 5 lettres du nom. Aperçu seulement.
function previewPseudo(email: string) {
  let local = email.trim().toLowerCase().split('@')[0] ?? '';
  local = local.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/æ/g, 'a').replace(/œ/g, 'o')
    .replace(/[^a-z0-9.]/g, '').replace(/[0-9]+$/, '');
  let base: string;
  if (local.includes('.')) {
    const [first, ...rest] = local.split('.');
    base = first.slice(0, 1) + rest.join('').replace(/[^a-z]/g, '').slice(0, 5);
  } else base = local.replace(/[^a-z]/g, '').slice(0, 6);
  return base.length >= 3 ? base : base.padEnd(3, 'x');
}

type AuthErr = { message?: string; status?: number; code?: string } | null;
const isRateLimit = (e: AuthErr) => !!e && (e.status === 429 || /rate limit|too many/i.test(`${e.code} ${e.message}`));
const isUnknownUser = (e: AuthErr) => !!e && /signups? not allowed|otp_disabled|user not found|signup_disabled/i.test(`${e.code} ${e.message}`);

export default function IntraLogin() {
  const supabase = createClient();
  const router = useRouter();
  const root = useRef<HTMLDivElement>(null);
  useMouseVars(root);
  const [mail, setMail] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'mail' | 'new' | 'code'>('mail');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [warp, setWarp] = useState(0);

  /** Envoie le code. Par défaut on ne crée jamais de compte : une faute de frappe ne doit pas donner un 2e compte. */
  async function requestCode(create: boolean) {
    setError('');
    const m = mail.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m)) { setError('Adresse mail invalide.'); return; }
    setBusy(true);
    const { error } = await supabase.auth.signInWithOtp({
      email: m,
      options: { shouldCreateUser: create, emailRedirectTo: `${window.location.origin}/auth/callback` },
    });
    setBusy(false);
    if (error) {
      if (isRateLimit(error)) { setError('Trop de codes demandés. Attends quelques minutes avant de réessayer.'); return; }
      if (!create && isUnknownUser(error)) { setStep('new'); return; }
      setError(create
        ? `Création impossible. L'intra est réservé aux adresses @${DOMAIN}.`
        : "Impossible d'envoyer le code. Réessaie dans un instant.");
      return;
    }
    setStep('code');
    setWarp((w) => w + 1);
  }
  const sendCode = (e: React.FormEvent) => { e.preventDefault(); requestCode(false); };

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!/^\d{6,8}$/.test(code.trim())) { setError('Entre le code reçu par mail.'); return; }
    setBusy(true);
    const { error } = await supabase.auth.verifyOtp({ email: mail.trim().toLowerCase(), token: code.trim(), type: 'email' });
    if (error) { setBusy(false); setError('Code incorrect ou expiré.'); return; }
    setWarp((w) => w + 1);
    setTimeout(() => { router.replace('/'); router.refresh(); }, 650);
  }

  return (
    <div ref={root} className="lg">
      <style>{CSS}</style>
      <Starfield constellations boost={warp} />
      <div className="lg-orbits" aria-hidden="true"><div className="lg-sweep" /><div className="lg-orbit o1" /><div className="lg-orbit o2" /><span className="lg-comet" /><span className="lg-comet c2" /></div>

      <main className="lg-stage">
        <div className="lg-emblem" aria-hidden="true">
          <svg className="lg-ring r1" viewBox="0 0 320 320"><circle cx="160" cy="160" r="156" fill="none" stroke="#17375A" strokeWidth="1" /><circle cx="160" cy="4" r="3" fill="#85B7EB" /></svg>
          <svg className="lg-ring r2" viewBox="0 0 320 320"><circle cx="160" cy="160" r="122" fill="none" stroke="#24486E" strokeWidth="1" strokeDasharray="2 7" /><circle cx="282" cy="160" r="4.5" fill="#378ADD" /></svg>
          <div className="lg-scene">
            <div className="lg-tilt"><div className="lg-float"><div className="lg-mono">
              <span className="f fr"><i className="ins ins0">INTRA</i><i className="ins ins1">INTRA</i></span>
              <span className="f bk" /><span className="f rt" /><span className="f lf" /><span className="f tp" /><span className="f bt" />
            </div></div></div>
            <span className="lg-glow" />
          </div>
        </div>
        <span className="lg-kick"><i />ACCÈS RÉSERVÉ · DFGSO3</span>
        <p className="lg-sub">Corrige, évalue, progresse. Entre étudiants.</p>

        {step === 'mail' ? (
          <form className="lg-box" onSubmit={sendCode}>
            <label className="lg-fld">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 7l9 6 9-6" /></svg>
              <input type="email" aria-label="Adresse mail de la fac" placeholder={`prenom.nom@${DOMAIN}`} autoComplete="email"
                value={mail} onChange={(e) => setMail(e.target.value)} autoFocus />
            </label>
            {error && <p className="lg-err" role="alert">{error}</p>}
            <button type="submit" className="lg-go" disabled={busy}>{busy ? 'Envoi…' : 'Recevoir mon code'} <span aria-hidden="true">→</span></button>
          </form>
        ) : step === 'new' ? (
          <div className="lg-box">
            <span className="lab-new">PREMIÈRE CONNEXION ?</span>
            <p className="lg-txt">Aucun compte n&apos;existe avec <b>{mail.trim().toLowerCase()}</b>.</p>
            <p className="lg-txt">Si c&apos;est bien ton adresse, on crée ton compte. Ton pseudo sera <b className="ps">{previewPseudo(mail)}</b> (ou {previewPseudo(mail)}2 s&apos;il est déjà pris).</p>
            <p className="lg-txt dim">Tu as déjà un compte ? Vérifie l&apos;adresse : une autre adresse crée un autre compte.</p>
            {error && <p className="lg-err" role="alert">{error}</p>}
            <button type="button" className="lg-go" disabled={busy} onClick={() => requestCode(true)}>{busy ? 'Envoi…' : 'Créer mon compte'} <span aria-hidden="true">→</span></button>
            <div className="lg-row"><button type="button" className="lg-link" onClick={() => { setStep('mail'); setError(''); }}>← changer d&apos;adresse</button></div>
          </div>
        ) : (
          <form className="lg-box" onSubmit={verify}>
            <span className="lg-lab">CODE ENVOYÉ À {mail.trim().toLowerCase()}</span>
            <input className="lg-code" inputMode="numeric" autoComplete="one-time-code" maxLength={8} aria-label="Code reçu par mail"
              value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} autoFocus placeholder="••••••" />
            {error && <p className="lg-err" role="alert">{error}</p>}
            <button type="submit" className="lg-go" disabled={busy}>{busy ? 'Entrée…' : 'Entrer'} <span aria-hidden="true">→</span></button>
            <div className="lg-row">
              <button type="button" className="lg-link" onClick={() => { setStep('mail'); setCode(''); setError(''); }}>← changer d&apos;adresse</button>
              <button type="button" className="lg-link" onClick={() => requestCode(false)} disabled={busy}>Renvoyer le code</button>
            </div>
          </form>
        )}
      </main>
      <div className="lg-foot" aria-hidden="true"><span><b>170</b> ÉTUDIANTS</span><span><b>21</b> ÉTOILES</span><span><b>0</b> PROF</span></div>
    </div>
  );
}

const CSS = `
html,body{background:#06182B}
.lg{--mx:0;--my:0;position:relative;min-height:100dvh;overflow:hidden;background:radial-gradient(ellipse at 50% 38%,#0E2B49 0%,#081F36 45%,#06182B 80%);font-family:Inter,system-ui,sans-serif;color:#FFFFFF;display:flex;flex-direction:column;align-items:center;justify-content:center}
.lg-orbits{position:absolute;inset:-40px;pointer-events:none;transform:translate3d(calc(var(--mx) * -14px),calc(var(--my) * -14px),0)}
.lg-orbit{position:absolute;left:50%;top:50%;border-radius:50%;border:1px solid #13355A;transform:translate(-50%,-50%)}
.lg-orbit.o1{width:1300px;height:1300px;border-style:dashed;animation:lgspinc 400s linear infinite}
.lg-orbit.o2{width:900px;height:900px;animation:lgspinc 260s linear infinite reverse}
.lg-orbit.o2::before{content:"";position:absolute;left:50%;top:-4px;width:8px;height:8px;border-radius:4px;background:#378ADD;box-shadow:0 0 12px #378ADD}
@keyframes lgspinc{to{transform:translate(-50%,-50%) rotate(360deg)}}
.lg-sweep{position:absolute;left:50%;top:50%;width:1300px;height:1300px;transform:translate(-50%,-50%);border-radius:50%;background:conic-gradient(from 0deg,transparent 0,rgba(55,138,221,.06) 9%,transparent 20%);animation:lgspinc 24s linear infinite}
.lg-comet{position:absolute;left:8%;top:14%;width:150px;height:1.5px;border-radius:1px;background:linear-gradient(90deg,transparent,#CFE3F7);opacity:0;transform:rotate(17deg);animation:lgcomet 13s ease-in 4s infinite}
.lg-comet.c2{left:55%;top:6%;animation-duration:17s;animation-delay:11s}
@keyframes lgcomet{0%{opacity:0;translate:0 0}1%{opacity:1}7%{opacity:0;translate:620px 190px}100%{opacity:0;translate:620px 190px}}
.lg-stage{position:relative;z-index:1;display:flex;flex-direction:column;align-items:center;gap:26px;padding:40px 24px 96px;width:100%;max-width:560px}
.lg-emblem{position:relative;width:240px;height:240px;display:flex;align-items:center;justify-content:center;transform:translate3d(calc(var(--mx) * 16px),calc(var(--my) * 16px),0)}
.lg-emblem::before{content:"";position:absolute;width:180px;height:240px;border-radius:50%;background:radial-gradient(ellipse,rgba(55,138,221,.22),transparent 70%);animation:lgbreathe 7s ease-in-out infinite}
@keyframes lgbreathe{0%,100%{transform:scale(.85);opacity:.75}50%{transform:scale(1.08);opacity:1}}
.lg-ring{position:absolute;inset:10px;width:220px;height:220px}
.lg-ring.r1{animation:lgspin 50s linear infinite}.lg-ring.r2{animation:lgspin 18s linear infinite reverse}
@keyframes lgspin{to{transform:rotate(360deg)}}
.lg-scene{position:relative;width:200px;height:220px;perspective:900px;display:flex;align-items:center;justify-content:center}
.lg-tilt{transform-style:preserve-3d;transform:rotateX(calc(-6deg + var(--my) * -12deg)) rotateZ(calc(var(--mx) * 3deg))}
.lg-float{transform-style:preserve-3d;animation:lgfl 16s ease-in-out infinite}
@keyframes lgfl{0%,100%{transform:translateY(0)}50%{transform:translateY(-5px)}}
.lg-mono{position:relative;width:72px;height:162px;transform-style:preserve-3d;animation:lgrot 34s cubic-bezier(.45,0,.55,1) infinite}
@keyframes lgrot{0%,100%{transform:rotateY(-16deg) rotateX(2deg) rotateZ(-1deg)}30%{transform:rotateY(-4deg) rotateX(-1.5deg) rotateZ(.8deg)}60%{transform:rotateY(12deg) rotateX(1deg) rotateZ(1.4deg)}80%{transform:rotateY(2deg) rotateX(2.5deg) rotateZ(-.4deg)}}
.lg-mono .f{position:absolute;left:50%;top:50%;backface-visibility:hidden;overflow:hidden}
.lg-mono .fr,.lg-mono .bk{width:72px;height:162px;margin:-81px 0 0 -36px;background:linear-gradient(165deg,#22395A 0%,#0C1A2B 32%,#04090F 62%,#0A1828 88%,#16304F 100%);box-shadow:inset 0 0 0 1px rgba(133,183,235,.22),inset 0 2px 0 rgba(207,227,247,.35)}
.lg-mono .fr{transform:translateZ(9px)}
.lg-mono .bk{transform:rotateY(180deg) translateZ(9px)}
.lg-mono .rt,.lg-mono .lf{width:18px;height:162px;margin:-81px 0 0 -9px;background:linear-gradient(180deg,#14283F,#050B13 60%,#0B1A2B);box-shadow:inset 0 0 0 1px rgba(133,183,235,.14)}
.lg-mono .rt{transform:rotateY(90deg) translateZ(36px)}
.lg-mono .lf{transform:rotateY(-90deg) translateZ(36px)}
.lg-mono .tp,.lg-mono .bt{width:72px;height:18px;margin:-9px 0 0 -36px}
.lg-mono .tp{transform:rotateX(90deg) translateZ(81px);background:linear-gradient(90deg,#3A5C85,#6F9CCB 50%,#3A5C85)}
.lg-mono .bt{transform:rotateX(-90deg) translateZ(81px);background:#02060B}
.lg-mono .fr::after,.lg-mono .bk::after,.lg-mono .rt::after,.lg-mono .lf::after{content:"";position:absolute;left:-60%;top:-20%;width:45%;height:140%;background:linear-gradient(90deg,transparent,rgba(207,227,247,.38),transparent);transform:rotate(18deg) translateX(-120px);animation:lgsheen 14s cubic-bezier(.5,0,.3,1) infinite}
.lg-mono .bk::after{animation-delay:7s}.lg-mono .rt::after,.lg-mono .lf::after{animation-delay:2.2s}
@keyframes lgsheen{0%{transform:rotate(18deg) translateX(-120px)}40%,100%{transform:rotate(18deg) translateX(320px)}}
.lg-mono .fr::before,.lg-mono .bk::before{content:"";position:absolute;inset:0;background:radial-gradient(ellipse 60% 25% at 30% 12%,rgba(133,183,235,.22),transparent 70%)}
.lg-mono .ins{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);writing-mode:vertical-rl;text-orientation:upright;font:400 17px Michroma,'JetBrains Mono',sans-serif;font-style:normal;letter-spacing:.22em;line-height:1;white-space:nowrap;z-index:1}
.lg-mono .ins0{color:rgba(133,183,235,.035);text-shadow:0 -1px 0 rgba(0,0,0,.25)}
.lg-mono .ins1{color:transparent;background:linear-gradient(162deg,transparent 0 36%,rgba(207,227,247,.8) 50%,transparent 64% 100%);background-size:100% 400%;background-position:0 0;-webkit-background-clip:text;background-clip:text;animation:lginscr 14s cubic-bezier(.5,0,.3,1) infinite}
@keyframes lginscr{0%{background-position:0 0}40%,100%{background-position:0 100%}}
.lg-glow{position:absolute;left:50%;bottom:6px;width:130px;height:18px;margin-left:-65px;border-radius:50%;background:radial-gradient(ellipse,rgba(55,138,221,.5),transparent 70%);animation:lgmgl 16s ease-in-out infinite}
@keyframes lgmgl{0%,100%{transform:scale(1);opacity:.9}50%{transform:scale(.82);opacity:.55}}
.lg-kick{font:700 11px 'JetBrains Mono',monospace;letter-spacing:.22em;color:#85B7EB;display:flex;align-items:center;gap:10px}
.lg-kick i{width:6px;height:6px;border-radius:3px;background:#3FCF8E;box-shadow:0 0 10px #3FCF8E;animation:lgblink 2.4s ease-in-out infinite}
@keyframes lgblink{0%,100%{opacity:1}50%{opacity:.35}}
.lg-sub{margin:-8px 0 0;font-size:15px;line-height:1.5;color:#9DBDDC;text-align:center}
.lg-box{width:100%;max-width:420px;padding:24px;background:rgba(11,37,64,.72);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);clip-path:polygon(0 0,calc(100% - 22px) 0,100% 22px,100% 100%,22px 100%,0 calc(100% - 22px));display:flex;flex-direction:column;gap:14px;margin:0;animation:lgin .5s cubic-bezier(.2,.8,.2,1)}
@keyframes lgin{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}
.lg-lab{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.1em;color:#85B7EB;overflow-wrap:anywhere}
.lg-fld{display:flex;align-items:center;gap:10px;min-height:50px;padding:0 14px;border-radius:6px;background:rgba(6,24,43,.8);border:1px solid #24486E;color:#6F8FB0;transition:border-color .2s,box-shadow .2s}
.lg-fld:focus-within{border-color:#378ADD;box-shadow:0 0 0 3px rgba(55,138,221,.2);color:#85B7EB}
.lg-fld input{flex:1;min-width:0;background:transparent;border:none;outline:none;color:#FFFFFF;font:16px Inter,sans-serif}
.lg-fld input::placeholder{color:#4F6F90}
.lg-code{min-height:58px;border-radius:6px;background:rgba(6,24,43,.8);border:1px solid #24486E;color:#FFFFFF;text-align:center;font:700 26px 'JetBrains Mono',monospace;letter-spacing:.4em;outline:none;padding:0 0 0 .4em}
.lg-code:focus{border-color:#378ADD;box-shadow:0 0 0 3px rgba(55,138,221,.2)}
.lg-code::placeholder{color:#24486E}
.lg-go{min-height:50px;border:none;border-radius:6px;background:#FFFFFF;color:#0B2540;font:700 15px Inter,sans-serif;display:flex;align-items:center;justify-content:center;gap:10px;cursor:pointer;position:relative;overflow:hidden;transition:background .2s}
.lg-go::after{content:"";position:absolute;inset:0;background:linear-gradient(90deg,transparent,rgba(133,183,235,.45),transparent);transform:translateX(-100%);animation:lgsh 5s ease-in-out infinite}
@keyframes lgsh{0%{transform:translateX(-100%)}50%,100%{transform:translateX(110%)}}
.lg-go:hover{background:#CFE3F7}
.lg-go:disabled{opacity:.7;cursor:wait}
.lg-err{margin:0;font-size:13px;color:#F2A3A3}
.lab-new{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.12em;color:#EF9F27}
.lg-txt{margin:0;font-size:14px;line-height:1.5;color:#CFE3F7;overflow-wrap:anywhere}
.lg-txt b{color:#FFFFFF}.lg-txt .ps{font-family:'JetBrains Mono',monospace;color:#85B7EB}
.lg-txt.dim{font-size:12px;color:#7F9DBB}
.lg-row{display:flex;justify-content:space-between;align-items:center;gap:12px}
.lg-link{background:none;border:none;padding:6px 0;color:#85B7EB;font:600 12px Inter,sans-serif;cursor:pointer}
.lg-link:hover{color:#CFE3F7}
.lg-foot{position:absolute;bottom:28px;left:0;right:0;z-index:1;display:flex;justify-content:center;gap:28px;font:700 11px 'JetBrains Mono',monospace;letter-spacing:.14em;color:#4F6F90}
.lg-foot b{color:#9DBDDC;font-weight:700}
@media (max-width:520px){.lg-foot{gap:16px;font-size:10px}.lg-emblem{transform:scale(.85)}}
@media (prefers-reduced-motion: reduce){.lg *,.lg *::before,.lg *::after{animation:none!important;transition:none!important}.lg-comet{display:none}}
`;
