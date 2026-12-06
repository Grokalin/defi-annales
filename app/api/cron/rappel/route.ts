import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { timingSafeEqual } from 'crypto';

export const dynamic = 'force-dynamic';

type Who = { email: string | null; name: string | null; pseudo: string | null };
type Due = { id: string; slot_at: string; item: string | null; student: Who; corrector: Who };

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
const label = (w: Who) => (w.name ?? w.pseudo ?? 'ton camarade') + (w.pseudo && w.name && w.name !== w.pseudo ? ` (@${w.pseudo})` : '');

function same(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Rappel de révélation, appelé chaque minute par la tâche planifiée de Supabase (0056).
 * Protégé par CRON_SECRET (le même secret que private.cron_secret dans la base).
 */
export async function POST(req: NextRequest) {
  const secret = process.env.CRON_SECRET, key = process.env.BREVO_API_KEY, sender = process.env.BREVO_SENDER;
  if (!secret || !same(req.headers.get('x-cron-secret') ?? '', secret)) return NextResponse.json({ error: 'Accès refusé' }, { status: 401 });
  if (!key || !sender) return NextResponse.json({ sent: 0, reason: 'mail non configuré' });
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  const { data, error } = await supabase.rpc('corr_reveal_due', { p_secret: secret });
  if (error) return NextResponse.json({ error: 'Base indisponible' }, { status: 500 });
  const origin = new URL(req.url).origin;
  let sent = 0;
  for (const d of (data as Due[] | null) ?? []) {
    const item = d.item ?? 'ton projet', at = hhmm(d.slot_at), link = `${origin}/correction/${d.id}`;
    const msgs = [
      { to: d.corrector, subject: `À ${at} : tu corriges ${label(d.student)} · ${item}`,
        lines: [`Ta correction sur « ${item} » commence à ${at}. Tu corriges ${label(d.student)}.`,
          'Retrouvez-vous en vrai ou en appel. La grille s’ouvre à l’heure pile sur la page de la correction. La correction ne peut plus être annulée.'] },
      { to: d.student, subject: `À ${at} : ${label(d.corrector)} te corrige · ${item}`,
        lines: [`Ta correction sur « ${item} » commence à ${at}. Ton correcteur : ${label(d.corrector)}.`,
          'Retrouvez-vous en vrai ou en appel, et garde la page de la correction ouverte : la première question s’y affichera. La correction ne peut plus être annulée.'] },
    ];
    for (const m of msgs) {
      if (!m.to.email) continue;
      const html = `<div style="font-family:Inter,Arial,sans-serif;max-width:520px;color:#0B2540">${m.lines.map((l) => `<p style="font-size:15px;line-height:1.5">${esc(l)}</p>`).join('')}`
        + `<p><a href="${link}" style="display:inline-block;padding:12px 20px;background:#0B2540;color:#FFFFFF;text-decoration:none;font-weight:600">Ouvrir la correction</a></p>`
        + `<p style="font-size:12px;color:#6F8FB0">Tu reçois ce mail parce qu’une correction commence bientôt sur l’intra.</p></div>`;
      const r = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'api-key': key, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ sender: { email: sender, name: 'L’intra' }, to: [{ email: m.to.email, name: m.to.name ?? undefined }],
          subject: m.subject, htmlContent: html, textContent: `${m.lines.join('\n\n')}\n\nOuvrir la correction : ${link}` }),
      });
      if (r.ok) sent++;
    }
  }
  return NextResponse.json({ sent });
}
