import { STAR_LABEL, levelOf, type Mastery } from '@/lib/cours';
import { PEER_COLORS, hash } from '@/lib/universe';
import { STAR_CSS } from './cours/stars';
import CorrProfile, { CorrSummary, type CorrProfileData } from './correction/CorrProfile';

export type PublicProfile = {
  pseudo: string; private?: boolean;
  name?: string; me?: boolean; staff?: boolean; xp?: number; since?: string; last_seen?: string | null; week_seconds?: number;
  ring?: number; ring_name?: string | null; clears?: { ring: number; name: string | null }[];
  projects?: { id: string; title: string; color: string; subject: string; ue_code: string; mastery: Mastery }[];
};

const ONLINE_MS = 3 * 60 * 1000;

function seenLabel(iso?: string | null) {
  if (!iso) return 'Jamais connecté';
  const ms = Date.now() - new Date(iso).getTime();
  if (ms < ONLINE_MS) return 'En ligne';
  const min = Math.round(ms / 60000);
  if (min < 60) return `Vu il y a ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `Vu il y a ${h} h`;
  const d = Math.round(h / 24);
  return d < 30 ? `Vu il y a ${d} j` : `Vu le ${new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}`;
}

const hm = (s: number) => { const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h ? `${h} h ${String(m).padStart(2, '0')}` : `${m} min`; };

/** Profil public d'un étudiant : identité, niveau, temps de connexion, cycle, projets, avis. */
export default function ProfileView({ pseudo, profile, off, demo, corr, tab }: { pseudo: string; profile: PublicProfile | null; off: boolean; demo?: boolean; corr?: CorrProfileData | null; tab?: string }) {
  if (!profile || profile.private) {
    return (
      <section className="n-card pf-empty">
        <style>{CSS}</style>
        <h2>{off ? 'Les profils arrivent très bientôt' : profile?.private ? `Le profil de ${profile.pseudo} est privé` : 'Aucun étudiant ne porte ce pseudo'}</h2>
        <p>{off ? 'Le bocal doit encore activer cette page.' : profile?.private ? 'Cet étudiant a choisi de ne pas apparaître dans le classement.' : `« ${pseudo} » n’existe pas (ou n’est pas encore inscrit à l’intra).`}</p>
        <a href="/holygraph" className="pf-back">← Retour au holy graph</a>
      </section>
    );
  }

  const p = profile;
  const base = `/profil/${encodeURIComponent(p.pseudo)}`;
  const col = PEER_COLORS[hash(p.pseudo + '#') % PEER_COLORS.length];
  const lv = levelOf(p.xp ?? 0);
  const online = !!p.last_seen && Date.now() - new Date(p.last_seen).getTime() < ONLINE_MS;
  const projects = p.projects ?? [];
  const novas = projects.filter((x) => x.mastery?.state === 'gold').length;
  const initials = (p.name ?? p.pseudo).split(' ').map((w) => w.charAt(0)).join('').slice(0, 2).toUpperCase() || p.pseudo.slice(0, 2).toUpperCase();

  return (
    <div className="pf">
      <style>{STAR_CSS}</style>
      <style>{CSS}</style>
      <a href="/holygraph" className="pf-back">← Holy graph</a>
      {demo && <p className="pf-demo"><b>APERÇU</b>Étudiant fictif : ces données sont inventées, rien n’est en base. Seul le bocal voit cette page.</p>}

      <section className="n-banner-n pf-head" style={{ ['--pc' as string]: col }}>
        <div className="pf-hex"><span>{initials}</span>{online && <i className="pf-dot" aria-hidden="true" />}</div>
        <div className="pf-id">
          <h1>{p.pseudo}{p.staff && <em className="pf-staff">BOCAL</em>}{p.me && <em className="pf-me">C’est toi</em>}</h1>
          {p.name && <span className="pf-name">{p.name}</span>}
          <span className={`pf-seen ${online ? 'on' : ''}`}>{online && <i aria-hidden="true" />}{seenLabel(p.last_seen)}</span>
        </div>
        <div className="pf-cycle">
          <span className="n-lab">CYCLE</span>
          <b>{p.ring_name ?? '—'}</b>
          {(p.clears ?? []).length > 0 && <span className="pf-clears">{p.clears!.map((c) => <em key={c.ring}>✦ {c.name ?? `Anneau ${c.ring}`}</em>)}</span>}
        </div>
        <div className="pf-lvl">
          <div className="pf-lvlt"><b>Niveau {lv.level}</b><span>{lv.pct} %</span></div>
          <div className="pf-track"><div className="pf-fill" style={{ width: `${lv.pct}%` }} /></div>
          <span className="pf-xp">{p.xp ?? 0} XP · encore {lv.toNext} pour le niveau {lv.level + 1}</span>
        </div>
      </section>

      <div className="pf-stats">
        <div className="n-card pf-stat"><span className="n-lab">PROJETS SUIVIS</span><b>{projects.length}</b></div>
        <div className="n-card pf-stat"><span className="n-lab">NOVAS</span><b className="gold">{novas}</b></div>
        <div className="n-card pf-stat"><span className="n-lab">CETTE SEMAINE</span><b>{hm(p.week_seconds ?? 0)}</b></div>
        <div className="n-card pf-stat"><span className="n-lab">CYCLES VALIDÉS</span><b>{(p.clears ?? []).length}</b></div>
      </div>

      {corr && !corr.private && (
        <nav className="pf-tabs" aria-label="Sections du profil">
          <a href={base} className={tab !== 'correcteur' ? 'on' : ''} aria-current={tab !== 'correcteur' ? 'page' : undefined}>Projets</a>
          <a href={`${base}?onglet=correcteur`} className={tab === 'correcteur' ? 'on' : ''} aria-current={tab === 'correcteur' ? 'page' : undefined}>Correcteur{corr.level.level ? ` · niv. ${corr.level.level}` : ''}</a>
        </nav>
      )}

      {corr && !corr.private && tab === 'correcteur' ? <CorrProfile c={corr} /> : <div className="pf-cols">
        <section className="n-card">
          <div className="n-ch"><h2 className="n-ct">Projets</h2>{projects.length > 0 && <span className="pf-n">{projects.length}</span>}</div>
          {!projects.length ? <p className="pf-dim">{p.me ? 'Tu n’es inscrit à aucun projet pour l’instant.' : `${p.pseudo} n’est inscrit à aucun projet pour l’instant.`}</p> : (
            <ul className="pf-list">
              {projects.map((x) => (
                <li key={x.id}>
                  <a href={`/cours/${x.id}`} className="pf-row">
                    <span className={`star s-${x.mastery.state === 'none' ? 'app' : x.mastery.state} ${x.mastery.pale ? 'pale' : ''}`} style={{ width: 26, height: 26 }} aria-hidden="true" />
                    <span className="pf-t"><b>{x.title}</b><em style={{ color: x.color }}>{x.subject}</em></span>
                    <span className="pf-st"><b>{x.mastery.pct} %</b><em>{STAR_LABEL[x.mastery.state]}</em></span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </section>
        {corr && !corr.private ? <CorrSummary c={corr} href={`${base}?onglet=correcteur`} /> : (
          <section className="n-card">
            <div className="n-ch"><h2 className="n-ct">Avis</h2></div>
            <p className="pf-dim">Les avis arrivent avec les corrections entre étudiants : tu pourras lire ce que ses corrigés pensent de ses corrections.</p>
          </section>
        )}
      </div>}
    </div>
  );
}

const CSS = `
.pf{display:flex;flex-direction:column;gap:20px}
.pf-demo{margin:0;display:flex;align-items:center;gap:10px;font-size:13px;color:#F5C77E}.pf-demo b{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.12em;padding:3px 8px;background:#EF9F27;color:#3A2405}
.pf-back{align-self:flex-start;font:700 12px 'JetBrains Mono',monospace;letter-spacing:.06em}
.pf-head{position:relative;display:grid;grid-template-columns:auto minmax(0,1.3fr) minmax(0,1fr) minmax(0,1.4fr);align-items:center;gap:28px;padding:28px 36px}
@media (max-width:1000px){.pf-head{grid-template-columns:auto 1fr}.pf-cycle,.pf-lvl{grid-column:1 / -1}}
.pf-hex{position:relative;width:112px;height:100px;display:flex;align-items:center;justify-content:center;background:#E6F1FB;clip-path:polygon(25% 0,75% 0,100% 50%,75% 100%,25% 100%,0 50%)}
.pf-hex::before{content:"";position:absolute;inset:4px;background:var(--pc,#378ADD);clip-path:polygon(25% 0,75% 0,100% 50%,75% 100%,25% 100%,0 50%)}
.pf-hex span{position:relative;font:800 34px Inter,sans-serif;color:#0B2540}
.pf-dot{position:absolute;right:16px;bottom:6px;width:16px;height:16px;border-radius:50%;background:#3FCF8E;border:3px solid #10304F}
.pf-id{display:flex;flex-direction:column;gap:4px;min-width:0}
.pf-id h1{margin:0;display:flex;align-items:center;gap:10px;flex-wrap:wrap;font:700 32px 'JetBrains Mono',monospace;color:#FFFFFF;overflow-wrap:anywhere}
.pf-staff,.pf-me{font:700 10px 'JetBrains Mono',monospace;font-style:normal;letter-spacing:.1em;padding:3px 8px;clip-path:polygon(5px 0,100% 0,100% calc(100% - 5px),calc(100% - 5px) 100%,0 100%,0 5px)}
.pf-staff{background:#EF9F27;color:#3A2405}.pf-me{background:#17375A;color:#CFE3F7}
.pf-name{font-size:16px;color:#CFE3F7}
.pf-seen{display:flex;align-items:center;gap:6px;font-size:13px;font-weight:600;color:#9DBDDC}
.pf-seen.on{color:#3FCF8E}.pf-seen i{width:8px;height:8px;border-radius:50%;background:#3FCF8E;animation:live 2s ease-in-out infinite}
.pf-cycle{display:flex;flex-direction:column;gap:4px;padding-left:24px;border-left:1px solid #24486E}
.pf-cycle b{font-size:20px;color:#FFFFFF}
.pf-clears{display:flex;flex-wrap:wrap;gap:6px}.pf-clears em{font:700 10px 'JetBrains Mono',monospace;font-style:normal;color:#F5C77E}
.pf-lvl{display:flex;flex-direction:column;gap:8px}
.pf-lvlt{display:flex;justify-content:space-between;align-items:baseline}.pf-lvlt b{font-size:20px}.pf-lvlt span{font:700 16px 'JetBrains Mono',monospace;color:#85B7EB}
.pf-track{height:12px;border-radius:6px;background:rgba(6,24,43,.8);overflow:hidden}
.pf-fill{height:100%;border-radius:6px;background:linear-gradient(90deg,#185FA5,#378ADD 65%,#85B7EB);box-shadow:0 0 18px rgba(55,138,221,.6)}
.pf-xp{font-size:12px;color:#9DBDDC}
.pf-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:20px}
@media (max-width:900px){.pf-stats{grid-template-columns:repeat(2,minmax(0,1fr))}}
.pf-stat b{font:700 30px 'JetBrains Mono',monospace;color:#FFFFFF}.pf-stat b.gold{color:#F5C77E}
.pf-tabs{display:flex;gap:6px;flex-wrap:wrap}
.pf-tabs a{min-height:38px;padding:0 16px;display:inline-flex;align-items:center;border:1px solid #24486E;color:#CFE3F7!important;font:600 13.5px Inter,sans-serif;text-decoration:none}
.pf-tabs a:hover{border-color:#85B7EB}.pf-tabs a.on{background:#FFFFFF;color:#0B2540!important;border-color:#FFFFFF}
.pf-cols{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr);gap:20px;align-items:start}
@media (max-width:900px){.pf-cols{grid-template-columns:1fr}}
.pf-n{font:700 11px 'JetBrains Mono',monospace;padding:3px 8px;border-radius:999px;background:#17375A;color:#CFE3F7}
.pf-dim{margin:0;font-size:13.5px;line-height:1.5;color:#9DBDDC}
.pf-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.pf-row{display:flex;align-items:center;gap:12px;min-height:52px;padding:6px 14px;border-radius:10px;background:#10304F;color:#FFFFFF!important}
.pf-row:hover{background:#17375A}
.pf-t{flex:1;min-width:0;display:flex;flex-direction:column}.pf-t b{font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pf-t em{font:700 10px 'JetBrains Mono',monospace;font-style:normal;letter-spacing:.1em;text-transform:uppercase}
.pf-st{display:flex;flex-direction:column;align-items:flex-end}.pf-st b{font:700 14px 'JetBrains Mono',monospace}.pf-st em{font-size:11px;font-style:normal;color:#9DBDDC}
.pf-empty{align-items:flex-start;padding:28px}.pf-empty h2{margin:0;font-size:18px}.pf-empty p{margin:0;font-size:14px;color:#9DBDDC}
`;
