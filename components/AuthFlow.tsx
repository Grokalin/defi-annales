'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { Logo } from './ui';

const DOMAIN = 'etu.u-paris.fr';
const PSEUDO_RE = /^[A-Za-z0-9_]{3,20}$/;

export default function AuthFlow({ mode }: { mode: 'inscription' | 'connexion' }) {
  const supabase = createClient();
  const router = useRouter();
  const [pseudo, setPseudo] = useState('');
  const [mail, setMail] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'form' | 'code'>('form');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const signup = mode === 'inscription';
  const pseudoOk = PSEUDO_RE.test(pseudo);
  const mailOk = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail.trim());
  const isStudent = mail.trim().toLowerCase().endsWith(`@${DOMAIN}`);
  const showP = tried || pseudo.length > 0;
  const showM = tried || mail.length > 0;

  async function sendCode() {
    setTried(true);
    setError('');
    if ((signup && !pseudoOk) || !mailOk) return;
    setBusy(true);
    if (signup) {
      const { data: free } = await supabase.rpc('pseudo_available', { p_pseudo: pseudo });
      if (!free) { setBusy(false); setError('Ce pseudo est déjà pris.'); return; }
    }
    const { error } = await supabase.auth.signInWithOtp({
      email: mail.trim().toLowerCase(),
      options: {
        shouldCreateUser: signup,
        data: signup ? { pseudo } : undefined,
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
                ? "20 questions par jour sur l'UE1, la correction tout de suite, et ta place au classement en direct."
                : 'Entre ton adresse étudiante, on t’envoie un code de connexion.'}
            </p>
            <form onSubmit={(e) => { e.preventDefault(); sendCode(); }} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              {signup && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <label htmlFor="pseudo" style={{ fontSize: 14, fontWeight: 600 }}>Pseudo</label>
                  <input id="pseudo" className={`field ${showP && !pseudoOk ? 'err' : ''}`} autoComplete="nickname"
                    placeholder="molaire_rapide" value={pseudo} onChange={(e) => setPseudo(e.target.value)} />
                  <span className={`hint ${showP && !pseudoOk ? 'err' : ''}`}>
                    {showP && !pseudoOk ? '3 à 20 caractères : lettres, chiffres ou _' : "C'est le nom affiché au classement"}
                  </span>
                </div>
              )}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <label htmlFor="mail" style={{ fontSize: 14, fontWeight: 600 }}>Adresse mail étudiante</label>
                <input id="mail" type="email" className={`field ${showM && !mailOk ? 'err' : ''}`} autoComplete="email"
                  placeholder={`prenom.nom@${DOMAIN}`} value={mail} onChange={(e) => setMail(e.target.value)} />
                <span className={`hint ${showM && !mailOk ? 'err' : ''}`}>
                  {showM && !mailOk ? 'Adresse mail invalide' : showM && !isStudent ? `Utilise ton adresse en @${DOMAIN}` : 'Elle reste privée, personne ne la voit'}
                </span>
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
              On t&apos;a envoyé un mail à <strong style={{ color: 'var(--ink)' }}>{mail}</strong>. Clique sur le lien qu&apos;il contient, ou entre ici le code s&apos;il y en a un.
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
          Réservé aux étudiants d&apos;odontologie de la fac. Seul ton pseudo est visible des autres.
        </p>
      </div>
    </div>
  );
}
