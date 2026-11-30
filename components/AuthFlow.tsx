'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { Logo } from './ui';

const DOMAIN = 'etu.u-paris.fr';
// Même règle que la base (make_pseudo) : 1re lettre du prénom + 5 lettres du nom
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

export default function AuthFlow({ mode }: { mode: 'inscription' | 'connexion' }) {
  const supabase = createClient();
  const router = useRouter();
  const [mail, setMail] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'form' | 'code'>('form');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const signup = mode === 'inscription';
  const mailOk = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail.trim());
  const isStudent = mail.trim().toLowerCase().endsWith(`@${DOMAIN}`);
  const showM = tried || mail.length > 0;

  async function sendCode() {
    setTried(true);
    setError('');
    if (!mailOk) return;
    setBusy(true);
    const { error } = await supabase.auth.signInWithOtp({
      email: mail.trim().toLowerCase(),
      options: {
        shouldCreateUser: signup,
        emailRedirectTo: `${window.location.origin}/auth/callback`,
      },
    });
    setBusy(false);
    if (error) {
      setError(signup
        ? 'Inscription impossible. Vérifie ton adresse, ou connecte-toi si tu as déjà un compte.'
        : "Aucun compte avec cette adresse. Inscris-toi d'abord.");
      return;
    }
    setStep('code');
  }

  async function verify() {
    setError('');
    if (!/^\d{6,8}$/.test(code.trim())) { setError('Entre le code reçu par mail.'); return; }
    setBusy(true);
    const { error } = await supabase.auth.verifyOtp({ email: mail.trim().toLowerCase(), token: code.trim(), type: 'email' });
    setBusy(false);
    if (error) { setError('Code incorrect ou expiré.'); return; }
    router.replace('/');
    router.refresh();
  }

  return (
    <div className="shell">
      <div className="page" style={{ paddingTop: 28 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Logo /><span style={{ fontWeight: 700, fontSize: 18 }}>Défi Annales</span>
        </div>

        {step === 'form' ? (
          <>
            <h1 style={{ margin: '28px 0 6px', fontSize: 30, fontWeight: 700, letterSpacing: '-0.03em', lineHeight: 1.15 }}>
              {signup ? 'Rejoins le défi de ta promo' : 'Content de te revoir'}
            </h1>
            <p style={{ margin: '0 0 22px', fontSize: 16, lineHeight: 1.5, color: '#33475C' }}>
              {signup
                ? "20 questions par jour sur l'UE1, la correction tout de suite, et ta place au classement en direct. Juste ton adresse étudiante, pas de mot de passe."
                : 'Entre ton adresse étudiante, on t’envoie un code de connexion.'}
            </p>
            <form onSubmit={(e) => { e.preventDefault(); sendCode(); }} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <label htmlFor="mail" style={{ fontSize: 14, fontWeight: 600 }}>Adresse mail étudiante</label>
                <input id="mail" type="email" className={`field ${showM && !mailOk ? 'err' : ''}`} autoComplete="email"
                  placeholder={`prenom.nom@${DOMAIN}`} value={mail} onChange={(e) => setMail(e.target.value)} />
                <span className={`hint ${showM && !mailOk ? 'err' : ''}`}>
                  {showM && !mailOk ? 'Adresse mail invalide' : showM && !isStudent ? `Utilise ton adresse en @${DOMAIN}` : 'Elle reste privée, personne ne la voit'}
                </span>
                {signup && mailOk && (
                  <p style={{ margin: '6px 0 0', fontSize: 14 }}>
                    Ton pseudo sera <strong style={{ fontFamily: 'var(--mono)', color: 'var(--blue)' }}>{previewPseudo(mail)}</strong>
                    <span className="hint"> (1re lettre du prénom + 5 lettres du nom)</span>
                  </p>
                )}
              </div>
              {signup && (
                <p className="hint" style={{ margin: 0, lineHeight: 1.5 }}>
                  En créant ton compte, tu acceptes la <Link href="/charte">charte d&apos;utilisation</Link>.
                </p>
              )}
              {error && <p className="hint err" role="alert" style={{ margin: 0 }}>{error}</p>}
              <button className="btn" type="submit" disabled={busy}>
                {busy ? 'Envoi…' : signup ? 'Créer mon compte' : 'Recevoir mon code'}
              </button>
            </form>
            <p style={{ marginTop: 18, textAlign: 'center', fontSize: 14, color: 'var(--muted)' }}>
              {signup
                ? <>Déjà inscrit ? <Link href="/connexion" style={{ fontWeight: 600 }}>Se connecter</Link></>
                : <>Pas encore de compte ? <Link href="/inscription" style={{ fontWeight: 600 }}>S&apos;inscrire</Link></>}
            </p>
          </>
        ) : (
          <section className="card sheet" style={{ marginTop: 48, textAlign: 'center', padding: '28px 22px' }}>
            <h1 style={{ margin: '0 0 8px', fontSize: 24, fontWeight: 700 }}>Vérifie ta boîte mail</h1>
            <p style={{ margin: '0 0 18px', fontSize: 15, lineHeight: 1.55, color: '#33475C' }}>
              On t&apos;a envoyé un code à <strong style={{ color: 'var(--ink)' }}>{mail}</strong>. Entre-le ici. Tu resteras connecté sur cet appareil.
            </p>
            <form onSubmit={(e) => { e.preventDefault(); verify(); }} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <label htmlFor="code" className="hint">Code reçu par mail</label>
              <input id="code" className="field" inputMode="numeric" autoComplete="one-time-code" maxLength={8}
                value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                style={{ textAlign: 'center', fontSize: 26, letterSpacing: 8, fontFamily: 'var(--mono)' }} />
              {error && <p className="hint err" role="alert" style={{ margin: 0 }}>{error}</p>}
              <button className="btn" type="submit" disabled={busy}>{busy ? 'Vérification…' : 'Valider le code'}</button>
            </form>
            <button className="link-btn" style={{ marginTop: 8 }} onClick={() => { setStep('form'); setCode(''); setError(''); }}>
              Modifier mon adresse
            </button>
          </section>
        )}
        <p className="hint" style={{ marginTop: 28, textAlign: 'center', fontSize: 12 }}>
          Réservé aux étudiants d&apos;odontologie de la fac. Les autres ne voient que ton pseudo, et tu peux te retirer du classement.
        </p>
      </div>
    </div>
  );
}
