import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

type Info = { event: 'accepted' | 'finished' | 'reviewed' | 'booked' | 'booked_student'; id: string; slot_at: string | null; passed: boolean | null;
  to: string | null; to_name: string | null; from_pseudo: string | null; item: string | null; item_id: string };

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
const when = (iso: string | null) => (iso
  ? new Date(iso).toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' })
  : 'dès que possible');

function mail(i: Info, origin: string) {
  const who = i.from_pseudo ?? 'Un camarade', item = i.item ?? 'ton projet';
  const link = `${origin}/correction/${i.id}`;
  const m = {
    accepted: { subject: `${who} va te corriger · ${item}`, lines: [`${who} a accepté ta correction sur « ${item} ».`, `Rendez-vous : ${when(i.slot_at)}. Retrouvez-vous en vrai ou en appel, et garde la page de la correction ouverte : la première question s’y affichera.`], cta: 'Ouvrir la correction' },
    finished: { subject: `Ta correction est terminée · ${item}`, lines: [`${who} a terminé ta correction sur « ${item} » : ${i.passed ? 'réussie' : 'à refaire'}.`, 'Évalue ton correcteur pour que la correction compte. Ton avis sera public sur son profil.'], cta: 'Voir le résultat et évaluer' },
    booked: { subject: `Une correction t’attend · ${item} · ${when(i.slot_at)}`, lines: [`Un étudiant a réservé une correction sur « ${item} » pendant l’une de tes disponibilités : ${when(i.slot_at)}.`, 'Tu découvriras qui c’est 15 minutes avant, par mail et sur la page de la correction ; la grille s’ouvre à l’heure pile. Si tu ne peux plus, retire-toi depuis la page de la correction avant la révélation : un autre correcteur disponible prendra ta place. Une fois les identités révélées, la correction ne peut plus être annulée.'], cta: 'Ouvrir la correction' },
    booked_student: { subject: `Ta correction est réservée · ${item} · ${when(i.slot_at)}`, lines: [`Ta correction sur « ${item} » est réservée : ${when(i.slot_at)}.`, 'Ton correcteur sera révélé 15 minutes avant, sur la page de la correction ; la grille s’ouvre à l’heure pile. Si tu annules avant la révélation, tu perds ton point de correction ; après, la correction ne peut plus être annulée. Tu recevras un rappel 15 minutes avant.'], cta: 'Ouvrir la correction' },
    reviewed: { subject: `${who} a évalué ta correction · ${item}`, lines: [`${who} a donné son avis sur ta correction de « ${item} ».`, 'Il est visible sur ton profil de correcteur.'], cta: 'Voir son avis' },
  }[i.event];
  const html = `<div style="font-family:Inter,Arial,sans-serif;max-width:520px;color:#0B2540">${m.lines.map((l) => `<p style="font-size:15px;line-height:1.5">${esc(l)}</p>`).join('')}`
    + `<p><a href="${link}" style="display:inline-block;padding:12px 20px;background:#0B2540;color:#FFFFFF;text-decoration:none;font-weight:600">${esc(m.cta)}</a></p>`
    + `<p style="font-size:12px;color:#6F8FB0">Tu reçois ce mail parce qu’une correction t’attend sur l’intra.</p></div>`;
  return { subject: m.subject, html, text: `${m.lines.join('\n\n')}\n\n${m.cta} : ${link}` };
}

/**
 * Mails de correction (Brevo). L'adresse du destinataire n'est donnée qu'à l'acteur de l'événement, une seule fois
 * (corr_mail). Sans BREVO_API_KEY et BREVO_SENDER dans Vercel, rien n'est envoyé. La clé ne quitte jamais le serveur.
 */
export async function POST(req: NextRequest) {
  const key = process.env.BREVO_API_KEY, sender = process.env.BREVO_SENDER;
  let body: { id?: string; event?: string };
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'Requête invalide' }, { status: 400 }); }
  if (!body.id || !/^[0-9a-f-]{36}$/i.test(body.id) || !['accepted', 'finished', 'reviewed', 'booked', 'booked_student'].includes(body.event ?? '')) {
    return NextResponse.json({ error: 'Requête invalide' }, { status: 400 });
  }
  if (!key || !sender) return NextResponse.json({ sent: false, reason: 'mail non configuré' });
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Connexion requise' }, { status: 401 });
  const { data, error } = await supabase.rpc('corr_mail', { p_id: body.id, p_event: body.event });
  const info = data as Info | null;
  if (error || !info?.to) return NextResponse.json({ sent: false });
  const m = mail(info, new URL(req.url).origin);
  const r = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': key, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ sender: { email: sender, name: 'L’intra' }, to: [{ email: info.to, name: info.to_name ?? undefined }], subject: m.subject, htmlContent: m.html, textContent: m.text }),
  });
  return NextResponse.json({ sent: r.ok });
}
