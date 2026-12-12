'use strict';
const express = require('express');
const { str, requireRole } = require('../guards');
const { MODES, bogotaParts, fromSqliteUtc, dayNumber } = require('../format');

const DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

module.exports = function vetRoutes(db) {
  const router = express.Router();
  router.use('/veterinario', requireRole('veterinario'));

  const openRequest = (id) => db.prepare(`
    SELECT r.*, a.name AS animal_name, a.kind AS animal_kind, a.location AS animal_location,
           a.place_detail AS animal_place
    FROM requests r JOIN animals a ON a.id = r.animal_id
    WHERE r.id = ? AND r.status = 'abierta'`).get(Number(id) || 0);

  // ---------------------------------------------------------------- Solicitudes abiertas
  router.get('/veterinario', (req, res) => {
    const open = db.prepare(`
      SELECT r.id, r.reason, r.urgency, r.created_at, a.name AS animal_name, a.kind AS animal_kind,
             a.location AS animal_location, a.place_detail AS animal_place,
             (SELECT p.proposed_at FROM proposals p WHERE p.request_id = r.id AND p.vet_id = ?) AS my_proposed_at
      FROM requests r JOIN animals a ON a.id = r.animal_id
      WHERE r.status = 'abierta'
      ORDER BY CASE r.urgency WHEN 'urgente' THEN 0 ELSE 1 END, r.created_at DESC, r.id DESC`).all(req.user.id);
    const assigned = db.prepare(`
      SELECT r.id, r.reason, r.urgency, a.name AS animal_name, a.kind AS animal_kind,
             a.location AS animal_location, a.place_detail AS animal_place,
             p.proposed_at, p.mode, u.name AS owner_name, u.email AS owner_email
      FROM proposals p
      JOIN requests r ON r.id = p.request_id
      JOIN animals a ON a.id = r.animal_id
      JOIN users u ON u.id = r.owner_id
      WHERE p.vet_id = ? AND p.status = 'aceptada' AND r.status = 'asignada'
      ORDER BY p.proposed_at`).all(req.user.id);
    res.render('vet-panel', {
      title: 'Panel veterinario', navbarTitle: 'Panel veterinario', navAction: 'logout', open, assigned,
    });
  });

  // ---------------------------------------------------------------- Proponer fecha
  router.get('/veterinario/solicitudes/:id/proponer', (req, res, next) => {
    const request = openRequest(req.params.id);
    if (!request) return next();
    if (db.prepare('SELECT 1 FROM proposals WHERE request_id = ? AND vet_id = ?').get(request.id, req.user.id)) {
      req.session.flash = { type: 'error', text: 'Ya enviaste una propuesta para esta solicitud.' };
      return res.redirect('/veterinario');
    }
    res.render('proponer', {
      title: 'Proponer fecha', navbarTitle: 'Proponer fecha', back: '/veterinario', request,
      values: { mode: 'domicilio' }, errors: {}, minDate: bogotaParts().iso,
    });
  });

  router.post('/veterinario/solicitudes/:id/proponer', (req, res, next) => {
    const request = openRequest(req.params.id);
    if (!request) return next();
    const values = { proposed_at: str(req.body.proposed_at), mode: str(req.body.mode), message: str(req.body.message) };
    const errors = {};
    const nowIso = bogotaParts().iso;
    if (!DATETIME_RE.test(values.proposed_at)) errors.proposed_at = 'Elige una fecha y una hora.';
    else if (values.proposed_at <= nowIso) errors.proposed_at = 'La fecha y la hora deben ser posteriores a este momento.';
    if (!MODES[values.mode]) errors.mode = 'Elige dónde atenderás al animal.';
    if (values.message.length > 300) errors.message = 'Usa máximo 300 caracteres.';
    if (Object.keys(errors).length) {
      return res.status(400).render('proponer', {
        title: 'Proponer fecha', navbarTitle: 'Proponer fecha', back: '/veterinario', request, values, errors, minDate: nowIso,
      });
    }
    try {
      db.prepare('INSERT INTO proposals (request_id, vet_id, proposed_at, mode, message) VALUES (?, ?, ?, ?, ?)')
        .run(request.id, req.user.id, values.proposed_at, values.mode, values.message);
      req.session.flash = { type: 'info', text: 'Enviamos tu propuesta al dueño.' };
    } catch (e) {
      if (!String(e.message).includes('UNIQUE')) throw e;
      req.session.flash = { type: 'error', text: 'Ya enviaste una propuesta para esta solicitud.' };
    }
    res.redirect('/veterinario');
  });

  // ---------------------------------------------------------------- Registrar atención
  const assignedToMe = (id, vetId) => db.prepare(`
    SELECT r.*, a.name AS animal_name, a.kind AS animal_kind, a.location AS animal_location,
           a.place_detail AS animal_place, p.proposed_at, p.mode
    FROM requests r
    JOIN animals a ON a.id = r.animal_id
    JOIN proposals p ON p.request_id = r.id AND p.status = 'aceptada'
    WHERE r.id = ? AND p.vet_id = ? AND r.status = 'asignada'`).get(Number(id) || 0, vetId);

  router.get('/veterinario/solicitudes/:id/atender', (req, res, next) => {
    const request = assignedToMe(req.params.id, req.user.id);
    if (!request) return next();
    res.render('atender', {
      title: 'Registrar atención', navbarTitle: 'Registrar atención', back: '/veterinario', request, values: {}, errors: {},
    });
  });

  router.post('/veterinario/solicitudes/:id/atender', (req, res, next) => {
    const request = assignedToMe(req.params.id, req.user.id);
    if (!request) return next();
    const values = { summary: str(req.body.summary), treatment: str(req.body.treatment) };
    const errors = {};
    if (values.summary.length < 5 || values.summary.length > 500) errors.summary = 'Describe la atención (entre 5 y 500 caracteres).';
    if (values.treatment.length > 500) errors.treatment = 'Usa máximo 500 caracteres.';
    if (Object.keys(errors).length) {
      return res.status(400).render('atender', {
        title: 'Registrar atención', navbarTitle: 'Registrar atención', back: '/veterinario', request, values, errors,
      });
    }
    db.transaction(() => {
      db.prepare('INSERT INTO treatments (request_id, animal_id, vet_id, summary, treatment) VALUES (?, ?, ?, ?, ?)')
        .run(request.id, request.animal_id, req.user.id, values.summary, values.treatment);
      db.prepare("UPDATE requests SET status = 'atendida' WHERE id = ?").run(request.id);
    })();
    req.session.flash = { type: 'info', text: 'Registramos la atención en el historial del animal.' };
    res.redirect('/veterinario');
  });

  // ---------------------------------------------------------------- Resumen de actividad
  router.get('/veterinario/resumen', (req, res) => {
    const count = (sql) => db.prepare(sql).get().c;
    const open = count("SELECT COUNT(*) AS c FROM requests WHERE status = 'abierta'");
    const urgent = count("SELECT COUNT(*) AS c FROM requests WHERE status = 'abierta' AND urgency = 'urgente'");
    const now = bogotaParts();
    const today = dayNumber(now);
    const weeks = new Array(7).fill(0); // la última posición es la semana en curso
    let attendedMonth = 0;
    for (const { attended_at: at } of db.prepare('SELECT attended_at FROM treatments WHERE vet_id = ?').all(req.user.id)) {
      const p = fromSqliteUtc(at);
      if (p.y === now.y && p.m === now.m) attendedMonth += 1;
      const diff = today - dayNumber(p);
      if (diff >= 0 && diff < 49) weeks[6 - Math.floor(diff / 7)] += 1;
    }
    const max = Math.max(...weeks, 1);
    const bars = weeks.map((n) => ({ n, h: n === 0 ? 4 : Math.max(10, Math.round((n / max) * 90)) }));
    res.render('reportes', {
      title: 'Resumen', navbarTitle: 'Resumen', back: '/veterinario', open, urgent, attendedMonth, bars,
      total: weeks.reduce((a, b) => a + b, 0),
    });
  });

  return router;
};
