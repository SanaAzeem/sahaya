// Downloads the YAMNet TensorFlow.js model into public/model/ so the app
// does not depend on the internet at the venue.
// Run once on a laptop with internet:   node scripts/fetch-model.js
const fs = require('fs');
const path = require('path');

const SOURCES = [
  'https://tfhub.dev/google/tfjs-model/yamnet/tfjs/1/',
  'https://www.kaggle.com/models/google/yamnet/tfJs/tfjs/1/'
];
const OUT = path.join(__dirname, '..', 'public', 'model');

async function get(url) {
  const r = await fetch(url + (url.includes('?') ? '&' : '?') + 'tfjs-format=file', { redirect: 'follow' });
  if (!r.ok) throw new Error(r.status + ' ' + url);
  return r;
}

async function tryBase(base) {
  const manifest = await (await get(base + 'model.json')).json();
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'model.json'), JSON.stringify(manifest));
  const shards = (manifest.weightsManifest || []).flatMap((g) => g.paths);
  for (const p of shards) {
    const buf = Buffer.from(await (await get(base + p)).arrayBuffer());
    fs.writeFileSync(path.join(OUT, p), buf);
    console.log('saved', p, Math.round(buf.length / 1024) + ' KB');
  }
}

(async () => {
  for (const base of SOURCES) {
    try {
      await tryBase(base);
      console.log('Done. Model saved in public/model/. Commit that folder.');
      return;
    } catch (e) {
      console.error('Failed from', base, '-', e.message);
    }
  }
  console.error('Could not download the model. Check your internet and try again.');
  process.exit(1);
})();