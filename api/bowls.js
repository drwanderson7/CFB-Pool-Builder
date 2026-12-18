// /api/bowls.js
// Syncs the Bowl Pick'em Tracker (bowls.html) between devices. Uses its own Redis key, separate
// from /api/setup and /api/bets, so it can never overwrite the pool builder or the bet tracker.
//
// Every pick, line and setting is its own field stored as [value, timestamp]. A POST sends only
// the fields that changed and the newest timestamp wins per field, so a pick made on the phone
// and a line typed on the laptop at the same time are both kept.

const KEY = 'cfb-splash-pool-builder:bowls';
const MAX_FIELDS = 5000;
const MAX_BYTES = 800000;

async function kvGet(url, token, key) {
  const response = await fetch(url + '/get/' + encodeURIComponent(key), {
    headers: { Authorization: 'Bearer ' + token }
  });
  if (!response.ok) throw new Error('KV GET failed: ' + response.status);
  const data = await response.json();
  return data.result || null;
}

async function kvSet(url, token, key, value) {
  const response = await fetch(url + '/set/' + encodeURIComponent(key), {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token },
    body: value
  });
  if (!response.ok) throw new Error('KV SET failed: ' + response.status);
  return response.json();
}

const validFields = f => !!f && typeof f === 'object' && !Array.isArray(f) &&
  Object.keys(f).length <= MAX_FIELDS &&
  Object.entries(f).every(([k, v]) => k.length <= 80 && k !== '__proto__' && Array.isArray(v) && v.length === 2 && Number.isFinite(v[1]) && v[1] > 0);

module.exports = async (req, res) => {
  const url = process.env.KV_REST_API_URL;
  const token = process.env.KV_REST_API_TOKEN;
  if (res.setHeader) res.setHeader('Cache-Control', 'no-store');

  if (!url || !token) {
    res.status(500).json({ error: 'Redis is not connected to this project yet (missing KV_REST_API_URL / KV_REST_API_TOKEN).' });
    return;
  }
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  if (req.method === 'POST' && !validFields(req.body && req.body.fields)) {
    res.status(400).json({ error: 'Invalid bowl pickem payload.' });
    return;
  }

  try {
    const raw = await kvGet(url, token, KEY);
    const fields = raw ? JSON.parse(raw).fields || {} : {};
    if (req.method === 'POST') {
      let changed = false;
      for (const [k, v] of Object.entries(req.body.fields)) {
        if (!fields[k] || v[1] > fields[k][1]) { fields[k] = v; changed = true; }
      }
      const json = JSON.stringify({ fields });
      if (json.length > MAX_BYTES || Object.keys(fields).length > MAX_FIELDS) {
        res.status(413).json({ error: 'Too much data to save.' });
        return;
      }
      if (changed) await kvSet(url, token, KEY, json);
    }
    res.status(200).json({ fields });
  } catch (err) {
    res.status(500).json({ error: 'Could not reach the saved bowl picks.' });
  }
};
