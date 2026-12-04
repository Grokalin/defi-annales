'use client';
import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { layoutGraph, parsePlan, SUBJECT_COLORS, TYPE_LABEL, type Item, type ItemType, type ParsedSubject } from '@/lib/hg-layout';
import { MIGRATION_UE } from '@/lib/ue';
import { CSS as BOCAL_CSS } from '../Bocal';
import HGPreview from './HGPreview';

const EXAMPLE = `UE1 – Le patient
Chirurgie orale
  CM Cellulites cervico-faciales – Pr Radoï
  CM Infections générales – Pr Radoï
  ED Cas cliniques d'infections
Patients à risque
  CM Neurologie
  CM Pneumologie
  CM Gastro-entérologie
  E-learning Prescription chez le patient à risque
Odontologie pédiatrique
  CM Traumatismes de la dent temporaire
  TP Pulpotomie sur dent temporaire`;

const TYPES: ItemType[] = ['cm', 'tp', 'ed', 'el'];

/** Assistant « Importer un plan » : on colle le plan Moodle, on vérifie l'arbre détecté, on crée l'UE. */
export default function UEImport() {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();
  const [step, setStep] = useState<1 | 2>(1);
  const [code, setCode] = useState('');
  const [title, setTitle] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [text, setText] = useState('');
  const [subs, setSubs] = useState<ParsedSubject[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const analyse = () => {
    const p = parsePlan(text);
    if (p.code && !code) setCode(p.code);
    if (p.title && !title) setTitle(p.title);
    setSubs(p.subjects);
    setStep(2);
  };

  const editSub = (si: number, f: (s: ParsedSubject) => ParsedSubject) => setSubs((l) => l.map((s, k) => (k === si ? f(s) : s)));
  const editItem = (si: number, ii: number, p: Partial<ParsedSubject['items'][number]>) =>
    editSub(si, (s) => ({ ...s, items: s.items.map((it, k) => (k === ii ? { ...it, ...p } : it)) }));

  /** Identifiants provisoires + suites résolues (une suite suit l'élément gardé juste au-dessus). */
  const resolved = useMemo(() => {
    const subjects = subs.map((s, si) => ({ id: `s${si}`, name: s.name || 'Sans nom', color: SUBJECT_COLORS[si % SUBJECT_COLORS.length] }));
    const items: (Item & { teacher: string | null; position: number })[] = [];
    subs.forEach((s, si) => {
      let prev: string | null = null, pos = 0;
      s.items.forEach((it, ii) => {
        if (!it.keep) return;
        const id = `s${si}-${ii}`;
        items.push({ id, subject_id: `s${si}`, type: it.type, title: it.title || 'Sans titre', teacher: it.teacher, parent_id: it.suite ? prev : null, position: pos++ });
        prev = id;
      });
    });
    return { subjects, items };
  }, [subs]);
  const graph = useMemo(() => layoutGraph(resolved.subjects, resolved.items), [resolved]);

  const create = async () => {
    setBusy(true); setErr('');
    const { data: last } = await supabase.from('ues').select('position').order('position', { ascending: false }).limit(1);
    const ueId = crypto.randomUUID();
    const { error: e1 } = await supabase.from('ues').insert({ id: ueId, code: code.trim() || 'UE', title: title.trim() || 'Nouvelle UE', subtitle: subtitle.trim() || null, position: ((last?.[0]?.position as number | undefined) ?? 0) + 1 });
    if (e1) { setBusy(false); setErr(e1.message); return; }
    const sid: Record<string, string> = {}, iid: Record<string, string> = {};
    resolved.subjects.forEach((s) => { sid[s.id] = crypto.randomUUID(); });
    resolved.items.forEach((i) => { iid[i.id] = crypto.randomUUID(); });
    if (resolved.subjects.length) {
      const { error } = await supabase.from('ue_subjects').insert(resolved.subjects.map((s, k) => ({ id: sid[s.id], ue_id: ueId, name: s.name, color: s.color, position: k })));
      if (error) { setBusy(false); setErr(error.message); return; }
    }
    if (resolved.items.length) {
      const { error } = await supabase.from('ue_items').insert(resolved.items.map((i) => ({
        id: iid[i.id], ue_id: ueId, subject_id: sid[i.subject_id], type: i.type, title: i.title, teacher: i.teacher, parent_id: i.parent_id ? iid[i.parent_id] : null, position: i.position,
      })));
      if (error) { setBusy(false); setErr(error.message); return; }
    }
    // les projets importés attendent dans le tiroir du constructeur de l'univers
    void ueId;
    router.push('/bocal/univers');
  };

  const kept = resolved.items.length;

  return (
    <div className="bc uei">
      <style>{BOCAL_CSS}</style>
      <style>{CSS}</style>
      <header className="bc-head">
        <div>
          <a href="/bocal/univers" className="uei-back">← Constructeur de l’univers</a>
          <h1>Importer un plan</h1>
          <p>Colle le plan de l&apos;UE depuis Moodle : une ligne par matière, puis ses cours en dessous. Tu vérifies ce que j&apos;ai compris, puis l&apos;UE est créée en brouillon.</p>
        </div>
        <ol className="uei-steps" aria-label="Étapes">
          <li className={step === 1 ? 'on' : 'done'}><b>1</b> Le plan</li>
          <li className={step === 2 ? 'on' : ''}><b>2</b> Vérifier</li>
          <li><b>3</b> Construire</li>
        </ol>
      </header>

      {err && <p className="bc-warn">{/PGRST|schema cache|does not exist/i.test(err) ? `Lance ${MIGRATION_UE} dans Supabase › SQL Editor. ` : ''}Détail : {err}</p>}

      {step === 1 ? (
        <div className="uei-one">
          <section className="n-card uei-panel">
            <div className="uei-row3">
              <label className="ued-f"><span>Code</span><input className="bc-input" value={code} placeholder="UE1" maxLength={12} onChange={(e) => setCode(e.target.value)} /></label>
              <label className="ued-f" style={{ flex: 2 }}><span>Titre</span><input className="bc-input" value={title} placeholder="Le patient" onChange={(e) => setTitle(e.target.value)} /></label>
              <label className="ued-f" style={{ flex: 2 }}><span>Sous-titre (facultatif)</span><input className="bc-input" value={subtitle} placeholder="Semestre 5" onChange={(e) => setSubtitle(e.target.value)} /></label>
            </div>
            <label className="ued-f"><span>Plan de l&apos;UE</span>
              <textarea className="bc-input uei-ta" rows={16} value={text} placeholder={EXAMPLE} onChange={(e) => setText(e.target.value)} spellCheck={false} />
            </label>
            <div className="bc-row">
              <button type="button" className="bc-mini" onClick={() => setText(EXAMPLE)}>Essayer avec un exemple</button>
              <button type="button" className="bc-btn" disabled={!text.trim()} onClick={analyse}>Analyser le plan →</button>
            </div>
          </section>
          <aside className="n-card uei-panel uei-help">
            <div className="ued-h"><span>COMMENT JE LIS LE PLAN</span></div>
            <p><b>UE1 – Titre</b> sur la première ligne : le code et le titre.</p>
            <p><b>Une ligne sans retrait</b> : une matière, donc une branche du graphe.</p>
            <p><b>Une ligne en retrait</b> (ou avec un tiret) : un élément de la matière au-dessus.</p>
            <p><b>CM, TP, ED / TD, E-learning</b> en début de ligne donnent le type. Sans mot-clé, c&apos;est un cours.</p>
            <p><b>« – Pr Nom »</b> en fin de ligne : l&apos;enseignant.</p>
            <p className="bc-dim">Les suites de cours se règlent à l&apos;étape suivante.</p>
          </aside>
        </div>
      ) : (
        <div className="uei-two">
          <section className="n-card uei-panel">
            <div className="ued-h"><span>CE QUE J&apos;AI DÉTECTÉ</span><span className="bc-dim">{subs.length} matière{subs.length > 1 ? 's' : ''} · {kept} élément{kept > 1 ? 's' : ''} gardé{kept > 1 ? 's' : ''}</span></div>
            {subs.length === 0 && <p className="bc-warn">Je n&apos;ai trouvé aucune matière. Reviens au plan et mets chaque matière sur sa propre ligne, sans retrait.</p>}
            {subs.map((s, si) => {
              let firstKept = -1;
              return (
                <div key={si} className="uei-sub">
                  <div className="uei-srow">
                    <span className="dot" style={{ background: SUBJECT_COLORS[si % SUBJECT_COLORS.length] }} />
                    <input className="bc-input" value={s.name} aria-label="Nom de la matière" onChange={(e) => editSub(si, (x) => ({ ...x, name: e.target.value }))} />
                    <button type="button" className="ued-ico" aria-label="Retirer la matière" onClick={() => setSubs((l) => l.filter((_, k) => k !== si))}>×</button>
                  </div>
                  {s.items.map((it, ii) => {
                    if (it.keep && firstKept < 0) firstKept = ii;
                    const canSuite = it.keep && firstKept >= 0 && firstKept < ii;
                    return (
                      <div key={ii} className={`uei-irow ${it.keep ? '' : 'off'} ${it.suite && canSuite ? 'suite' : ''}`}>
                        <input type="checkbox" checked={it.keep} aria-label="Garder" onChange={(e) => editItem(si, ii, { keep: e.target.checked })} />
                        <select className="bc-input t" value={it.type} aria-label="Type" onChange={(e) => editItem(si, ii, { type: e.target.value as ItemType })}>
                          {TYPES.map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
                        </select>
                        <input className="bc-input n" value={it.title} aria-label="Titre" onChange={(e) => editItem(si, ii, { title: e.target.value })} />
                        <input className="bc-input p" value={it.teacher ?? ''} placeholder="Enseignant" aria-label="Enseignant" onChange={(e) => editItem(si, ii, { teacher: e.target.value || null })} />
                        <button type="button" className={`uei-suite ${it.suite && canSuite ? 'on' : ''}`} disabled={!canSuite} aria-pressed={it.suite && canSuite}
                          title="Fait suite à l'élément au-dessus" onClick={() => editItem(si, ii, { suite: !it.suite })}>↳ suite</button>
                      </div>
                    );
                  })}
                  {!s.items.length && <p className="bc-dim" style={{ paddingLeft: 26 }}>Aucun élément : tu pourras en ajouter dans le constructeur.</p>}
                </div>
              );
            })}
            <div className="bc-row" style={{ marginTop: 6 }}>
              <button type="button" className="bc-mini" onClick={() => setStep(1)}>← Modifier le plan</button>
              <button type="button" className="bc-btn" disabled={busy || !subs.length} onClick={create}>{busy ? 'Création…' : 'Importer dans le tiroir de l’univers →'}</button>
            </div>
          </section>
          <section className="n-card uei-panel uei-prev">
            <div className="ued-h"><span>APERÇU</span><span className="bc-dim">{code || 'UE'} · {title || 'Sans titre'}</span></div>
            <div className="ued-canvas">{subs.length ? <HGPreview graph={graph} code={code || 'UE'} title={title} /> : null}</div>
          </section>
        </div>
      )}
    </div>
  );
}

const CSS = `
.uei-back{font:600 13px Inter,sans-serif;color:#85B7EB;text-decoration:none}
.uei-back:hover{color:#FFFFFF}
.uei-steps{list-style:none;margin:0;padding:0;display:flex;gap:6px}
.uei-steps li{display:flex;align-items:center;gap:8px;padding:6px 12px;border-radius:999px;border:1px solid #24486E;font:600 13px Inter,sans-serif;color:#6F8FB0}
.uei-steps li b{width:20px;height:20px;border-radius:50%;background:#17375A;display:inline-flex;align-items:center;justify-content:center;font:700 11px 'JetBrains Mono',monospace;color:#9DBDDC}
.uei-steps li.on{border-color:#FFFFFF;color:#FFFFFF}.uei-steps li.on b{background:#FFFFFF;color:#0B2540}
.uei-steps li.done{color:#7FD3A8;border-color:rgba(63,207,142,.4)}
.uei-one{display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:14px;align-items:start}
.uei-two{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:14px;align-items:start}
.uei-panel{padding:18px!important;gap:12px!important}
.uei-row3{display:flex;gap:12px;flex-wrap:wrap}.uei-row3>*{flex:1;min-width:120px}
.ued-f{display:flex;flex-direction:column;gap:6px}
.ued-f>span{font:600 12px Inter,sans-serif;color:#9DBDDC}
.ued-f .bc-input{width:100%;box-sizing:border-box}
.ued-h{display:flex;justify-content:space-between;align-items:center;gap:8px;font:700 10px 'JetBrains Mono',monospace;letter-spacing:.14em;color:#6F8FB0}
.uei-ta{padding:12px!important;font:13px/1.6 'JetBrains Mono',monospace!important;resize:vertical;min-height:300px}
.uei-ta::placeholder{color:#3D6185}
.uei-help p{margin:0;font-size:13px;line-height:1.5;color:#CFE3F7}
.uei-help b{color:#FFFFFF}
.uei-sub{display:flex;flex-direction:column;gap:6px;padding-bottom:12px;border-bottom:1px solid #17375A}
.uei-srow{display:flex;align-items:center;gap:10px}
.uei-srow .dot{width:12px;height:12px;border-radius:50%;flex:none}
.uei-srow .bc-input{flex:1;font-weight:700}
.uei-irow{display:grid;grid-template-columns:18px 112px minmax(0,1fr) 140px 74px;gap:8px;align-items:center;padding-left:22px;transition:padding .2s}
.uei-irow.suite{padding-left:44px}
.uei-irow.off .bc-input{opacity:.4}
.uei-irow .bc-input{min-height:34px;font-size:13px;width:100%;box-sizing:border-box}
.uei-irow input[type=checkbox]{width:16px;height:16px;accent-color:#378ADD}
.uei-suite{min-height:30px;border-radius:6px;border:1px solid #24486E;background:transparent;color:#6F8FB0;font:600 12px Inter,sans-serif;cursor:pointer}
.uei-suite.on{background:#FFFFFF;border-color:#FFFFFF;color:#0B2540}
.uei-suite:disabled{opacity:.3;cursor:default}
.ued-ico{width:28px;height:28px;border-radius:6px;border:1px solid #24486E;background:transparent;color:#CFE3F7;cursor:pointer;font-size:14px;flex:none}
.ued-ico:hover{border-color:#85B7EB}
.uei-prev{position:sticky;top:16px}
.ued-canvas{min-height:420px;border-radius:10px;background:radial-gradient(ellipse at center,#0E2B4A 0%,#06182B 72%);display:flex;align-items:center;justify-content:center;overflow:hidden}
.bc-btn:disabled{opacity:.45;cursor:default}
@media (max-width:1100px){.uei-one,.uei-two{grid-template-columns:1fr}.uei-irow{grid-template-columns:18px 100px minmax(0,1fr) 70px}.uei-irow .p{display:none}}
`;
