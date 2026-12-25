// A saved version of a project names its kits as they were. After a pad edit it must still play them that way: the freeze records beside the versions
// which frozen kit stands for the name, the version files stay as they are.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Projekte } from '../project/storage.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { dateiZugriff, friereEin } from '../project/kit_rendition.ts';
import { VERSIONEN_ORDNER } from '../project/versionen.ts';
import { zugangsZugriff } from '../areas/rack/project_zugriff.ts';
import { tmpOrdner, kopie } from './support/project.mjs';

const WEGE = {
  files: (w) => dateiZugriff(w),
  session: (w, pr) => zugangsZugriff({ offen: () => null, liesProjekt: (s) => pr.lies(s), projektListe: () => [{ slug: 'set' }],
    speichereProjekt: (s, p) => pr.speichere(s, p) }, () => w),
};

for (const [weg, baue] of Object.entries(WEGE)) {
  test(`a restored version plays the kit it was saved with (${weg})`, async (t) => {
    const d = tmpOrdner(t, 'fassungv-'), w = path.join(d, 'projekte'), kits = path.join(d, 'kits'), kit = path.join(kits, 'techno');
    fs.mkdirSync(kit, { recursive: true }); fs.mkdirSync(w);
    const schreibe = (gain) => {
      fs.writeFileSync(path.join(kit, 'bd.f32'), Buffer.alloc(64, 1));
      fs.writeFileSync(path.join(kit, 'kit.json'), JSON.stringify({ schema: 1, name: 'techno', klaenge: [{ note: 0, name: 'bd:0', datei: 'bd.f32', frames: 8, gain_db: gain }] }));
    };
    schreibe(0);
    const pr = new Projekte(w);
    const { slug } = pr.lege('set');
    assert.equal(slug, 'set');
    const mitKit = fuehreListeAus(pr.lies(slug), [{ befehl: 'spur_neu', art: 'instrument', name: 'Drums', geraet: { art: 'intern', name: 'kit', kit: 'techno' } }]).projekt;
    mitKit.rev += 1;
    pr.speichere(slug, mitKit);
    const id = pr.versionen.sichereBenannt(slug, 'before');
    const datei = path.join(w, slug, VERSIONEN_ORDNER, `${id}.json`), bytes = fs.readFileSync(datei);
    const kitVon = (p) => p.spuren[0].geraet.kit;
    const zugriff = baue(w, pr);
    const fest = await friereEin('techno', { ordner: kit, wurzel: kits }, { zugriff });
    assert.match(fest, /^techno-f[0-9a-f]{6}$/);
    schreibe(-9);   // the pad edit
    assert.equal(kitVon(pr.lies(slug)), fest);
    assert.equal(kitVon(pr.pruefeVersion(slug, id).projekt), fest, 'the version plays the kit as it was');
    assert.deepEqual(fs.readFileSync(datei), bytes, 'the version file is untouched');
    pr.stelleWiederHer(slug, id, 'andreas');
    assert.equal(kitVon(pr.lies(slug)), fest);
    // only versions name the kit now: the next edit still freezes for them
    const offen = fuehreListeAus(pr.lies(slug), [{ befehl: 'spur_neu', art: 'instrument', name: 'Two', geraet: { art: 'intern', name: 'kit', kit: 'techno' } }]).projekt;
    offen.rev += 1; pr.speichere(slug, offen);
    const spaeter = pr.versionen.sichereBenannt(slug, 'later');
    const ohne = kopie(pr.lies(slug)); ohne.spuren = []; ohne.rev += 1;
    pr.speichere(slug, ohne);
    const zweite = await friereEin('techno', { ordner: kit, wurzel: kits }, { zugriff });
    assert.match(zweite ?? '', /^techno-f[0-9a-f]{6}$/);
    assert.notEqual(zweite, fest);
    assert.equal(pr.pruefeVersion(slug, spaeter).projekt.spuren[1].geraet.kit, zweite);
    assert.equal(kitVon(pr.pruefeVersion(slug, id).projekt), fest, 'the older version keeps its own');
    // once every version is mapped, a further edit freezes nothing
    assert.equal(await friereEin('techno', { ordner: kit, wurzel: kits }, { zugriff }), null);
  });
}

// Years of projects hold hundreds of versions (111 MB here): the check before an edit must not stop the page server while it reads them.
for (const [weg, baue] of Object.entries(WEGE)) {
  test(`the check before a kit edit gives the event loop a turn between two version files (${weg})`, async (t) => {
    const d = tmpOrdner(t, 'fassungt-'), w = path.join(d, 'projekte'), kits = path.join(d, 'kits'), kit = path.join(kits, 'techno');
    fs.mkdirSync(kit, { recursive: true }); fs.mkdirSync(w);
    fs.writeFileSync(path.join(kit, 'kit.json'), JSON.stringify({ schema: 1, name: 'techno', klaenge: [] }));
    const pr = new Projekte(w);
    const { slug } = pr.lege('set');
    for (let i = 0; i < 6; i++) pr.versionen.sichereBenannt(slug, `v${i}`);
    const zugriff = baue(w, pr);
    let gelesen = 0;
    const echt = fs.readFileSync;
    t.mock.method(fs, 'readFileSync', (p, ...r) => { if (/\.versionen[\\/]\d{8}T[^\\/]*\.json$/.test(String(p))) gelesen++; return echt(p, ...r); });
    const staende = [0];
    let laeuft = true;
    const runde = () => { staende.push(gelesen); if (laeuft) setImmediate(runde); };
    setImmediate(runde);
    assert.equal(await friereEin('techno', { ordner: kit, wurzel: kits }, { zugriff }), null);
    laeuft = false; staende.push(gelesen);
    assert.ok(gelesen >= 6, `the versions are read (${gelesen})`);
    const meiste = Math.max(...staende.slice(1).map((n, i) => n - staende[i]));
    assert.equal(meiste, 1, `${meiste} version files read in one turn`);
  });
}
