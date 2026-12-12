'use strict';
const express = require('express');
const { hashPassword, verifyPassword } = require('../security');
const { str, homeFor, guestOnly } = require('../guards');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Hash falso: se verifica contra él cuando el correo no existe, para que el tiempo de respuesta sea parecido.
const DUMMY_HASH = hashPassword('contrasena-inexistente');

module.exports = function authRoutes(db) {
  const router = express.Router();

  const regenerate = (req, userId, flash) => new Promise((resolve, reject) => {
    req.session.regenerate((err) => {
      if (err) return reject(err);
      req.session.userId = userId;
      if (flash) req.session.flash = flash;
      req.session.save((e) => (e ? reject(e) : resolve()));
    });
  });

  router.get('/', (req, res) => res.redirect(req.user ? homeFor(req.user) : '/ingresar'));

  router.get('/ingresar', guestOnly, (req, res) => {
    res.render('login', { title: 'Ingresar', navbarTitle: 'PetCare Cimitarra', values: {}, error: null });
  });

  router.post('/ingresar', guestOnly, async (req, res, next) => {
    try {
      const email = str(req.body.email).toLowerCase();
      const password = typeof req.body.password === 'string' ? req.body.password : '';
      const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
      const ok = verifyPassword(password, row ? row.password_hash : DUMMY_HASH) && row;
      if (!ok) {
        return res.status(401).render('login', {
          title: 'Ingresar', navbarTitle: 'PetCare Cimitarra', values: { email }, error: 'Correo o contraseña incorrectos.',
        });
      }
      await regenerate(req, row.id);
      res.redirect(homeFor(row));
    } catch (e) { next(e); }
  });

  router.get('/registro', guestOnly, (req, res) => {
    res.render('registro', { title: 'Crear cuenta', navbarTitle: 'Crear cuenta', back: '/ingresar', values: { role: 'dueno' }, errors: {} });
  });

  router.post('/registro', guestOnly, async (req, res, next) => {
    try {
      const values = {
        name: str(req.body.name), email: str(req.body.email).toLowerCase(), role: str(req.body.role),
      };
      const password = typeof req.body.password === 'string' ? req.body.password : '';
      const errors = {};
      if (values.name.length < 2 || values.name.length > 80) errors.name = 'Escribe tu nombre (entre 2 y 80 caracteres).';
      if (!EMAIL_RE.test(values.email) || values.email.length > 120) errors.email = 'Escribe un correo válido.';
      if (password.length < 8 || password.length > 128) errors.password = 'La contraseña debe tener entre 8 y 128 caracteres.';
      if (!['dueno', 'veterinario'].includes(values.role)) errors.role = 'Elige cómo vas a usar PetCare.';
      if (!errors.email && db.prepare('SELECT 1 FROM users WHERE email = ?').get(values.email)) {
        errors.email = 'Ya existe una cuenta con ese correo.';
      }
      if (Object.keys(errors).length) {
        return res.status(400).render('registro', { title: 'Crear cuenta', navbarTitle: 'Crear cuenta', back: '/ingresar', values, errors });
      }
      const info = db.prepare('INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)')
        .run(values.name, values.email, hashPassword(password), values.role);
      await regenerate(req, info.lastInsertRowid, { type: 'info', text: `Bienvenido, ${values.name.split(' ')[0]}. Tu cuenta está lista.` });
      res.redirect(homeFor(values));
    } catch (e) { next(e); }
  });

  router.post('/salir', (req, res, next) => {
    req.session.destroy((err) => {
      if (err) return next(err);
      res.clearCookie('petcare.sid');
      res.redirect('/ingresar');
    });
  });

  return router;
};
