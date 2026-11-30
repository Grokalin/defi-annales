#!/usr/bin/env python3
"""
Convertit des questions en SQL d'import pour Défi Annales.

  python3 scripts/import_questions.py anki  <deck.apkg> <sortie.sql> [--ue UE1]
  python3 scripts/import_questions.py json  <questions.json> <sortie.sql>

- anki : lit un deck d'annales au format « Internat · Restitution » (HTML qcm/opts/opt ok).
  Les annales marquées « a_verifier » ou incomplètes arrivent en brouillon, les autres validées.
- json : liste de QCM d'entraînement ; ils arrivent en brouillon, à valider dans le backoffice.

Le SQL produit est réimportable : une question déjà importée (même external_ref) est mise à jour.
"""
import html as htmllib, json, re, sqlite3, sys, tempfile, zipfile, os

COURSE_NAMES = {
    'endocrinologie': 'Endocrinologie', 'cardiovasculaire': 'Cardio-vasculaire',
    'digestif': 'Digestif', 'hematologie': 'Hématologie', 'risques_medicaux': 'Risques médicaux',
    'pulmonaire': 'Pulmonaire', 'neurologie': 'Neurologie', 'biologie': 'Biologie', 'anatomie': 'Anatomie',
}
TAG_TO_COURSE = {'cardiologie': 'cardiovasculaire'}
ALLOWED = re.compile(r'</?(b|i|em|strong|br|sub|sup)\s*/?>', re.I)


def clean(fragment):
    """Garde seulement le gras, l'italique, les retours à la ligne, indices et exposants."""
    s = re.sub(r'<(/?)(b|i|em|strong|br|sub|sup)\b[^>]*>', r'<\1\2>', fragment or '', flags=re.I)
    s = re.sub(r'<(?!/?(b|i|em|strong|br|sub|sup)>)[^>]+>', ' ', s, flags=re.I)
    s = s.replace('&nbsp;', ' ')
    return re.sub(r'\s+', ' ', s).strip()


def text_only(fragment):
    return htmllib.unescape(re.sub(r'\s+', ' ', re.sub(r'<[^>]+>', ' ', fragment or ''))).strip()


def q(v):
    """Littéral SQL."""
    if v is None:
        return 'null'
    if isinstance(v, (list, dict)):
        v = json.dumps(v, ensure_ascii=False)
    return "'" + str(v).replace("'", "''") + "'"


def arr(letters):
    return "'{" + ','.join(letters) + "}'"


def open_collection(apkg):
    tmp = tempfile.mkdtemp()
    with zipfile.ZipFile(apkg) as z:
        names = z.namelist()
        if 'collection.anki21b' in names:
            import zstandard
            raw = zstandard.ZstdDecompressor().stream_reader(z.open('collection.anki21b')).read()
            path = os.path.join(tmp, 'c.db'); open(path, 'wb').write(raw)
        else:
            name = 'collection.anki21' if 'collection.anki21' in names else 'collection.anki2'
            z.extract(name, tmp); path = os.path.join(tmp, name)
    c = sqlite3.connect(path)
    c.create_collation('unicase', lambda a, b: (a.lower() > b.lower()) - (a.lower() < b.lower()))
    return c


def parse_anki(apkg, ue):
    c = open_collection(apkg)
    rows, report = [], []
    for nid, guid, tags, flds in c.execute('select id, guid, tags, flds from notes order by id'):
        f = flds.split('\x1f')
        front, back, trap = f[0], f[1], (f[4] if len(f) > 4 else '')
        tags = tags.split()
        m_ue = re.search(r'data-ue="([^"]*)"', front); m_n = re.search(r'data-n="([^"]*)"', front)
        theme = re.search(r'<div class="qcm-th">(.*?)</div>', front, re.S)
        stem = re.search(r'<div class="qcm-st">(.*?)</div>', front, re.S)
        opts = re.findall(r'<div class="opt( ok)?"><span class="l">([a-e])</span>(.*?)</div>', front, re.S)
        course = next((TAG_TO_COURSE.get(t, t) for t in tags if TAG_TO_COURSE.get(t, t) in COURSE_NAMES), None)
        session = next((t.split('_', 1)[1] for t in tags if re.match(r'annales_\d{4}-\d{2}$', t)), None)
        notes = []
        if not stem:
            report.append(f'IGNORÉE (format inconnu) : {text_only(front)[:80]}'); continue
        options = [{'letter': l, 'text': clean(t)} for ok, l, t in opts]
        correct = [l for ok, l, t in opts if ok]
        fmt = 'qcm' if options else 'qroc'
        answer = clean(back)
        if fmt == 'qcm':
            m = re.search(r'Réponse\s*:\s*([a-e](?:\s*,\s*[a-e])*)', text_only(back))
            if m and sorted(re.findall('[a-e]', m.group(1))) != sorted(correct):
                notes.append('réponse du verso différente des options cochées')
            if any(not o['text'] for o in options):
                notes.append('texte des options manquant')
            if not correct:
                notes.append('aucune bonne réponse marquée')
        if 'a_verifier' in tags:
            notes.append('correction incertaine dans l\'annale')
        status = 'brouillon' if notes else 'validee'
        src = 'Annale ' + (m_ue.group(1) if m_ue else ue) + (' · Q' + m_n.group(1) if m_n else '')
        rows.append(dict(ue=ue, course_id=course, kind='annale', format=fmt, status=status,
                         theme=text_only(theme.group(1)) if theme else None, stem=clean(stem.group(1)),
                         options=options, correct=correct, answer_text=answer, trap=clean(trap) or None,
                         source=src, exam_session=session, review_note='; '.join(notes) or None,
                         external_ref=f'anki:{nid}'))
        if notes:
            report.append(f'BROUILLON — {src} — {", ".join(notes)} — {text_only(stem.group(1))[:70]}')
    return rows, report


def parse_json(path):
    data = json.load(open(path, encoding='utf-8'))
    rows = []
    for d in data:
        rows.append(dict(ue=d.get('ue', 'UE1'), course_id=d['course_id'], kind='entrainement', format='qcm',
                         status='brouillon', theme=d.get('theme'), stem=d['stem'],
                         options=[{'letter': l, 'text': t} for l, t in zip('abcde', d['options'])],
                         correct=d['correct'], answer_text='Réponse : ' + ', '.join(d['correct']),
                         trap=d.get('trap'), source=d.get('source'), exam_session=None,
                         review_note='QCM d\'entraînement rédigé d\'après le cours : à relire',
                         external_ref=d['ref']))
    return rows, [f'{len(rows)} QCM d\'entraînement en brouillon']


def to_sql(rows):
    out = ['-- Généré par scripts/import_questions.py', 'begin;']
    courses = sorted({r['course_id'] for r in rows if r['course_id']})
    for i, cid in enumerate(courses):
        out.append(f"insert into public.courses (id, name, ue, sort) values ({q(cid)}, {q(COURSE_NAMES.get(cid, cid))}, "
                   f"{q(rows[0]['ue'])}, {i}) on conflict (id) do nothing;")
    cols = ['ue', 'course_id', 'kind', 'format', 'status', 'theme', 'stem', 'options', 'correct',
            'answer_text', 'trap', 'source', 'exam_session', 'review_note', 'external_ref']
    for r in rows:
        vals = [q(r[c]) if c not in ('options', 'correct') else
                (q(r[c]) + '::jsonb' if c == 'options' else arr(r[c])) for c in cols]
        upd = ', '.join(f'{c} = excluded.{c}' for c in cols if c not in ('status', 'external_ref'))
        out.append(f"insert into public.questions ({', '.join(cols)}) values ({', '.join(vals)}) "
                   f"on conflict (external_ref) do update set {upd};")
    out.append('commit;')
    return '\n'.join(out) + '\n'


if __name__ == '__main__':
    mode, src, dst = sys.argv[1], sys.argv[2], sys.argv[3]
    ue = sys.argv[sys.argv.index('--ue') + 1] if '--ue' in sys.argv else 'UE1'
    rows, report = parse_anki(src, ue) if mode == 'anki' else parse_json(src)
    open(dst, 'w', encoding='utf-8').write(to_sql(rows))
    n_val = sum(r['status'] == 'validee' for r in rows)
    print(f'{len(rows)} questions ({n_val} validées, {len(rows) - n_val} en brouillon) -> {dst}')
    print('\n'.join(report))
