'use strict';
const express = require('express');
const { str, requireRole } = require('../guards');
const { KINDS, LOCATIONS } = require('../format');

module.exports = function ownerRoutes(db) {
  const router = express.Router();
  router.use(['/panel', '/animales', '/solicitudes'], requireRole('dueno'));

  const ownedAnimal = (id, ownerId) =>
    db.prepare('SELECT * FROM animals WHERE id = ? AND owner_id = ?').get(Number(id) || 0, ownerId);

  const ownedRequest = (id, ownerId) =>
    db.prepare(`SELECT r.*, a.name AS animal_name, a.kind AS animal_kind, a.location AS animal_location,
                       a.place_detail AS animal_place
                FROM requests r JOIN animals a ON a.id = r.animal_id
                WHERE r.id = ? AND r.owner_id = ?`).get(Number(id) || 0, ownerId);

  const animalsOf = (ownerId) =>
    db.prepare('SELECT * FROM animals WHERE owner_id = ? ORDER BY name COLLATE NOCASE').all(ownerId);

  // ---------------------------------------------------------------- Panel principal
  router.get('/panel', (req, res) => {
    const uid = req.user.id;
    const animals = db.prepare(`
      SELECT a.*, (SELECT COUNT(*) FROM requests r
                   WHERE r.animal_id = a.id AND r.status IN ('abierta', 'asignada')) AS active
      FROM animals a WHERE a.owner_id = ? ORDER BY a.name COLLATE NOCASE`).all(uid);
    const urgentWithoutProposals = db.prepare(`
      SELECT COUNT(*) AS c FROM requests r
      WHERE r.owner_id = ? AND r.status = 'abierta' AND r.urgency = 'urgente'
        AND NOT EXISTS (SELECT 1 FROM proposals p WHERE p.request_id = r.id)`).get(uid).c;
    const withProposals = db.prepare(`
      SELECT COUNT(*) AS c FROM requests r
      WHERE r.owner_id = ? AND r.status = 'abierta'
        AND EXISTS (SELECT 1 FROM proposals p WHERE p.request_id = r.id AND p.status = 'pendiente')`).get(uid).c;
    res.render('panel', {
      title: 'Panel principal', navbarTitle: `Hola, ${req.user.name.split(' ')[0]}`, navAction: 'logout',
      containerClass: 'container--fab', animals, urgentWithoutProposals, withProposals,
    });
  });

  // ---------------------------------------------------------------- Mis animales
  router.get('/animales', (req, res) => {
    const q = str(req.query.q).slice(0, 60);
    const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    const animals = db.prepare(`SELECT * FROM animals WHERE owner_id = ? AND name LIKE ? ESCAPE '\\'
                                ORDER BY name COLLATE NOCASE`).all(req.user.id, like);
    res.render('animales', {
      title: 'Mis animales', navbarTitle: 'Mis animales', back: '/panel', navAction: 'add-animal', animals, q,
    });
  });

  router.get('/animales/nuevo', (req, res) => {
    res.render('animal-nuevo', {
      title: 'Nuevo animal', navbarTitle: 'Nuevo animal', back: '/animales',
      values: { kind: 'perro', location: 'casa' }, errors: {},
    });
  });

  router.post('/animales', (req, res) => {
    const values = {
      name: str(req.body.name), kind: str(req.body.kind), location: str(req.body.location),
      place_detail: str(req.body.place_detail), notes: str(req.body.notes),
    };
    const errors = {};
    if (!values.name || values.name.length > 60) errors.name = 'Escribe un nombre de hasta 60 caracteres.';
    if (!KINDS[values.kind]) errors.kind = 'Elige el tipo de animal.';
    if (!LOCATIONS[values.location]) errors.location = 'Indica dónde está el animal.';
    if (values.place_detail.length > 80) errors.place_detail = 'Usa máximo 80 caracteres.';
    if (values.notes.length > 200) errors.notes = 'Usa máximo 200 caracteres.';
    if (Object.keys(errors).length) {
      return res.status(400).render('animal-nuevo', {
        title: 'Nuevo animal', navbarTitle: 'Nuevo animal', back: '/animales', values, errors,
      });
    }
    db.prepare(`INSERT INTO animals (owner_id, name, kind, location, place_detail, notes)
                VALUES (?, ?, ?, ?, ?, ?)`)
      .run(req.user.id, values.name, values.kind, values.location, values.place_detail, values.notes);
    req.session.flash = { type: 'info', text: `Se guardó «${values.name}».` };
    res.redirect('/animales');
  });

  // ---------------------------------------------------------------- Historial del animal
  router.get('/animales/:id/historial', (req, res, next) => {
    const animal = ownedAnimal(req.params.id, req.user.id);
    if (!animal) return next();
    const treatments = db.prepare(`
      SELECT t.*, u.name AS vet_name
      FROM treatments t JOIN users u ON u.id = t.vet_id
      WHERE t.animal_id = ? ORDER BY t.attended_at DESC, t.id DESC`).all(animal.id);
    res.render('historial', {
      title: 'Historial del animal', navbarTitle: `Historial · ${animal.name}`, back: '/animales', animal, treatments,
    });
  });

  // ---------------------------------------------------------------- Solicitudes
  router.get('/solicitudes', (req, res) => {
    const requests = db.prepare(`
      SELECT r.*, a.name AS animal_name, a.kind AS animal_kind,
             (SELECT COUNT(*) FROM proposals p WHERE p.request_id = r.id) AS n_proposals
      FROM requests r JOIN animals a ON a.id = r.animal_id
      WHERE r.owner_id = ?
      ORDER BY CASE r.status WHEN 'abierta' THEN 0 WHEN 'asignada' THEN 1 ELSE 2 END, r.created_at DESC, r.id DESC`)
      .all(req.user.id);
    res.render('solicitudes', {
      title: 'Mis solicitudes', navbarTitle: 'Mis solicitudes', back: '/panel', requests,
    });
  });

  router.get('/solicitudes/nueva', (req, res) => {
    const preselected = ownedAnimal(req.query.animal, req.user.id);
    res.render('solicitud-nueva', {
      title: 'Nueva solicitud', navbarTitle: 'Nueva solicitud', back: '/panel', animals: animalsOf(req.user.id),
      values: { animal_id: preselected ? preselected.id : '', urgency: 'normal', reason: '' }, errors: {},
    });
  });

  router.post('/solicitudes', (req, res) => {
    const values = { animal_id: str(req.body.animal_id), reason: str(req.body.reason), urgency: str(req.body.urgency) || 'normal' };
    const errors = {};
    const animal = ownedAnimal(values.animal_id, req.user.id);
    if (!animal) errors.animal_id = 'Elige uno de tus animales.';
    if (values.reason.length < 5 || values.reason.length > 500) errors.reason = 'Cuéntanos qué pasa (entre 5 y 500 caracteres).';
    if (!['normal', 'urgente'].includes(values.urgency)) errors.urgency = 'Elige el nivel de urgencia.';
    if (Object.keys(errors).length) {
      return res.status(400).render('solicitud-nueva', {
        title: 'Nueva solicitud', navbarTitle: 'Nueva solicitud', back: '/panel', animals: animalsOf(req.user.id), values, errors,
      });
    }
    const info = db.prepare('INSERT INTO requests (animal_id, owner_id, reason, urgency) VALUES (?, ?, ?, ?)')
      .run(animal.id, req.user.id, values.reason, values.urgency);
    req.session.flash = { type: 'info', text: 'Publicamos tu solicitud. Los veterinarios ya pueden verla.' };
    res.redirect(`/solicitudes/${info.lastInsertRowid}`);
  });

  router.get('/solicitudes/:id', (req, res, next) => {
    const request = ownedRequest(req.params.id, req.user.id);
    if (!request) return next();
    const proposals = db.prepare(`
      SELECT p.*, u.name AS vet_name, u.email AS vet_email
      FROM proposals p JOIN users u ON u.id = p.vet_id
      WHERE p.request_id = ? ORDER BY p.proposed_at, p.id`).all(request.id);
    const accepted = proposals.find((p) => p.status === 'aceptada') || null;
    res.render('solicitud', {
      title: 'Propuestas recibidas', navbarTitle: `Propuestas para ${request.animal_name}`, back: '/solicitudes',
      request, proposals, accepted,
    });
  });

  router.post('/solicitudes/:id/propuestas/:pid/aceptar', (req, res, next) => {
    const request = ownedRequest(req.params.id, req.user.id);
    if (!request) return next();
    const accept = db.transaction(() => {
      if (request.status !== 'abierta') return false;
      const proposal = db.prepare("SELECT id FROM proposals WHERE id = ? AND request_id = ? AND status = 'pendiente'")
        .get(Number(req.params.pid) || 0, request.id);
      if (!proposal) return false;
      db.prepare(`UPDATE proposals SET status = CASE WHEN id = ? THEN 'aceptada' ELSE 'rechazada' END
                  WHERE request_id = ?`).run(proposal.id, request.id);
      db.prepare("UPDATE requests SET status = 'asignada' WHERE id = ?").run(request.id);
      return true;
    });
    req.session.flash = accept()
      ? { type: 'info', text: 'Aceptaste la propuesta. El veterinario fue asignado a tu solicitud.' }
      : { type: 'error', text: 'Esa propuesta ya no está disponible.' };
    res.redirect(`/solicitudes/${request.id}`);
  });

  return router;
};
