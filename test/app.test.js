'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { seed, DEMO_PASSWORD } = require('../scripts/seed');

let server, base, db;

before(async () => {
  const created = createApp({ dbPath: ':memory:', sessionSecret: 'test-secret' });
  db = created.db;
  seed(db);
  await new Promise((resolve) => { server = created.app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => { server.close(); db.close(); });

// Cliente mínimo con cookies y token CSRF.
class Client {
  constructor() { this.cookie = ''; }
  async req(method, path, form) {
    const headers = {};
    if (this.cookie) headers.cookie = this.cookie;
    let body;
    if (form) {
      headers['content-type'] = 'application/x-www-form-urlencoded';
      body = new URLSearchParams(form).toString();
    }
    const res = await fetch(base + path, { method, headers, body, redirect: 'manual' });
    const set = res.headers.getSetCookie();
    if (set.length) this.cookie = set.map((c) => c.split(';')[0]).join('; ');
    const text = await res.text();
    return { status: res.status, location: res.headers.get('location'), text, headers: res.headers };
  }
  get(path) { return this.req('GET', path); }
  async token(path) {
    const { text } = await this.get(path);
    const m = /name="_csrf" value="([0-9a-f]+)"/.exec(text);
    assert.ok(m, `sin token CSRF en ${path}`);
    return m[1];
  }
  async post(path, form, tokenFrom) {
    const _csrf = await this.token(tokenFrom || path);
    return this.req('POST', path, { ...form, _csrf });
  }
  async login(email) {
    const r = await this.post('/ingresar', { email, password: DEMO_PASSWORD }, '/ingresar');
    assert.equal(r.status, 302);
    return r;
  }
}

const asOwner = async () => { const c = new Client(); await c.login('alvaro@demo.petcare.co'); return c; };
const asVet = async (who = 'camilo') => { const c = new Client(); await c.login(`${who}@demo.petcare.co`); return c; };

test('rutas protegidas redirigen al login sin sesión', async () => {
  for (const p of ['/panel', '/animales', '/solicitudes', '/veterinario']) {
    const r = await new Client().get(p);
    assert.equal(r.status, 302, p);
    assert.equal(r.location, '/ingresar');
  }
});

test('cabeceras de seguridad: CSP sin scripts', async () => {
  const r = await new Client().get('/ingresar');
  assert.match(r.headers.get('content-security-policy'), /script-src 'none'/);
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
});

test('login: credenciales incorrectas -> 401 y mensaje', async () => {
  const c = new Client();
  const r = await c.post('/ingresar', { email: 'alvaro@demo.petcare.co', password: 'mala' }, '/ingresar');
  assert.equal(r.status, 401);
  assert.match(r.text, /Correo o contraseña incorrectos/);
  const r2 = await c.post('/ingresar', { email: 'noexiste@x.co', password: 'mala' }, '/ingresar');
  assert.equal(r2.status, 401);
});

test('POST sin token CSRF -> 403', async () => {
  const c = new Client();
  await c.get('/ingresar');
  const r = await c.req('POST', '/ingresar', { email: 'alvaro@demo.petcare.co', password: DEMO_PASSWORD });
  assert.equal(r.status, 403);
});

test('login redirige según rol', async () => {
  const o = new Client();
  assert.equal((await o.login('alvaro@demo.petcare.co')).location, '/panel');
  const v = new Client();
  assert.equal((await v.login('camilo@demo.petcare.co')).location, '/veterinario');
});

test('registro: valida campos y evita correos duplicados', async () => {
  const c = new Client();
  const bad = await c.post('/registro', { name: 'A', email: 'x', password: '123', role: 'otro' }, '/registro');
  assert.equal(bad.status, 400);
  assert.match(bad.text, /Escribe tu nombre/);
  assert.match(bad.text, /correo válido/);
  assert.match(bad.text, /8 y 128/);
  const dup = await c.post('/registro', { name: 'Otro Álvaro', email: 'ALVARO@demo.petcare.co', password: 'password123', role: 'dueno' }, '/registro');
  assert.equal(dup.status, 400);
  assert.match(dup.text, /Ya existe una cuenta/);
  const ok = await c.post('/registro', { name: 'Nuevo Usuario', email: 'nuevo@demo.petcare.co', password: 'password123', role: 'veterinario' }, '/registro');
  assert.equal(ok.status, 302);
  assert.equal(ok.location, '/veterinario');
  const hash = db.prepare('SELECT password_hash FROM users WHERE email = ?').get('nuevo@demo.petcare.co').password_hash;
  assert.match(hash, /^scrypt\$/);
  assert.ok(!hash.includes('password123'));
});

test('control de acceso por rol', async () => {
  const owner = await asOwner();
  assert.equal((await owner.get('/veterinario')).status, 403);
  const vet = await asVet();
  assert.equal((await vet.get('/panel')).status, 403);
  assert.equal((await vet.get('/solicitudes/nueva')).status, 403);
});

test('un dueño no puede ver datos de otro dueño', async () => {
  const marta = new Client();
  await marta.login('marta@demo.petcare.co');
  const alvaroAnimal = db.prepare("SELECT id FROM animals WHERE name = 'Firulais'").get().id;
  assert.equal((await marta.get(`/animales/${alvaroAnimal}/historial`)).status, 404);
  const alvaroReq = db.prepare("SELECT id FROM requests WHERE owner_id = (SELECT id FROM users WHERE email = 'alvaro@demo.petcare.co') LIMIT 1").get().id;
  assert.equal((await marta.get(`/solicitudes/${alvaroReq}`)).status, 404);
});

test('nuevo animal: valida y guarda (cierra la brecha D-8)', async () => {
  const c = await asOwner();
  const bad = await c.post('/animales', { name: '', kind: 'dragon', location: 'luna' }, '/animales/nuevo');
  assert.equal(bad.status, 400);
  const ok = await c.post('/animales', { name: 'Rex', kind: 'perro', location: 'casa', place_detail: 'Centro', notes: '' }, '/animales/nuevo');
  assert.equal(ok.status, 302);
  assert.match((await c.get('/animales?q=rex')).text, /Rex/);
  assert.doesNotMatch((await c.get('/animales?q=zzz')).text, /Rex/);
  // comodines de LIKE tratados como texto
  assert.doesNotMatch((await c.get('/animales?q=%25')).text, /Rex/);
});

test('XSS: el contenido del usuario se escapa', async () => {
  const c = await asOwner();
  await c.post('/animales', { name: '<script>alert(1)</script>', kind: 'otro', location: 'casa' }, '/animales/nuevo');
  const r = await c.get('/animales');
  assert.ok(!r.text.includes('<script>alert(1)</script>'));
  assert.match(r.text, /&lt;script&gt;/);
});

test('ciclo completo: publicar -> proponer -> aceptar -> atender -> historial', async () => {
  const owner = await asOwner();
  const michi = db.prepare("SELECT id FROM animals WHERE name = 'Michi'").get().id;

  // validación
  const bad = await owner.post('/solicitudes', { animal_id: String(michi), reason: 'no', urgency: 'normal' }, '/solicitudes/nueva');
  assert.equal(bad.status, 400);

  // publicar
  const pub = await owner.post('/solicitudes', { animal_id: String(michi), reason: 'Estornuda mucho y tiene lagañas', urgency: 'urgente' }, '/solicitudes/nueva');
  assert.equal(pub.status, 302);
  const rid = Number(pub.location.split('/').pop());

  // dos veterinarios proponen
  const camilo = await asVet('camilo');
  const lucia = await asVet('lucia');
  assert.match((await camilo.get('/veterinario')).text, /Estornuda mucho/);
  const past = await camilo.post(`/veterinario/solicitudes/${rid}/proponer`, { proposed_at: '2020-01-01T10:00', mode: 'domicilio', message: '' }, `/veterinario/solicitudes/${rid}/proponer`);
  assert.equal(past.status, 400);
  assert.match(past.text, /posteriores/);
  const future = (d) => `${new Date(Date.now() + d * 86400000).toISOString().slice(0, 10)}T10:00`;
  const p1 = await camilo.post(`/veterinario/solicitudes/${rid}/proponer`, { proposed_at: future(2), mode: 'domicilio', message: 'Voy a la casa' }, `/veterinario/solicitudes/${rid}/proponer`);
  assert.equal(p1.status, 302);
  const p2 = await lucia.post(`/veterinario/solicitudes/${rid}/proponer`, { proposed_at: future(3), mode: 'consultorio', message: '' }, `/veterinario/solicitudes/${rid}/proponer`);
  assert.equal(p2.status, 302);
  // propuesta duplicada del mismo veterinario
  const dup = await camilo.get(`/veterinario/solicitudes/${rid}/proponer`);
  assert.equal(dup.status, 302);

  // el dueño ve ambas y acepta la de Lucía
  const detail = await owner.get(`/solicitudes/${rid}`);
  assert.match(detail.text, /Dr\. Camilo Reyes/);
  assert.match(detail.text, /Dra\. Lucía Peña/);
  const luciaProp = db.prepare("SELECT p.id FROM proposals p JOIN users u ON u.id = p.vet_id WHERE p.request_id = ? AND u.email LIKE 'lucia%'").get(rid).id;
  const acc = await owner.post(`/solicitudes/${rid}/propuestas/${luciaProp}/aceptar`, {}, `/solicitudes/${rid}`);
  assert.equal(acc.status, 302);
  assert.equal(db.prepare('SELECT status FROM requests WHERE id = ?').get(rid).status, 'asignada');
  const states = db.prepare('SELECT u.email, p.status FROM proposals p JOIN users u ON u.id = p.vet_id WHERE p.request_id = ?').all(rid);
  assert.equal(states.find((s) => s.email.startsWith('lucia')).status, 'aceptada');
  assert.equal(states.find((s) => s.email.startsWith('camilo')).status, 'rechazada');

  // aceptar otra vez no cambia nada
  const again = await owner.post(`/solicitudes/${rid}/propuestas/${luciaProp}/aceptar`, {}, '/panel');
  assert.equal(again.status, 302);

  // Camilo (rechazado) no puede registrar la atención; Lucía sí
  assert.equal((await camilo.get(`/veterinario/solicitudes/${rid}/atender`)).status, 404);
  assert.equal((await lucia.get(`/veterinario/solicitudes/${rid}/atender`)).status, 200);
  const shortSummary = await lucia.post(`/veterinario/solicitudes/${rid}/atender`, { summary: 'ok', treatment: '' }, `/veterinario/solicitudes/${rid}/atender`);
  assert.equal(shortSummary.status, 400);
  const done = await lucia.post(`/veterinario/solicitudes/${rid}/atender`, { summary: 'Rinitis leve', treatment: 'Gotas oculares' }, `/veterinario/solicitudes/${rid}/atender`);
  assert.equal(done.status, 302);
  assert.equal(db.prepare('SELECT status FROM requests WHERE id = ?').get(rid).status, 'atendida');

  // aparece en el historial del animal
  const hist = await owner.get(`/animales/${michi}/historial`);
  assert.match(hist.text, /Rinitis leve/);
  assert.match(hist.text, /Gotas oculares/);

  // y no se puede registrar dos veces
  assert.equal((await lucia.get(`/veterinario/solicitudes/${rid}/atender`)).status, 404);
});

test('resumen del veterinario cuenta sus atenciones', async () => {
  const lucia = await asVet('lucia');
  const r = await lucia.get('/veterinario/resumen');
  assert.equal(r.status, 200);
  assert.match(r.text, /chart__bar/);
});

test('salir destruye la sesión', async () => {
  const c = await asOwner();
  const r = await c.post('/salir', {}, '/panel');
  assert.equal(r.status, 302);
  assert.equal((await c.get('/panel')).location, '/ingresar');
});

test('404 amigable', async () => {
  const r = await new Client().get('/no-existe');
  assert.equal(r.status, 404);
  assert.match(r.text, /No encontramos/);
});
