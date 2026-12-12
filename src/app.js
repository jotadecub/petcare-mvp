'use strict';
const path = require('path');
const express = require('express');
const session = require('express-session');
const { openDb } = require('./db');
const { csrf, securityHeaders } = require('./security');
const format = require('./format');

function createApp({ dbPath, sessionSecret, secureCookies = false } = {}) {
  const db = openDb(dbPath || path.join(__dirname, '..', 'data', 'petcare.db'));
  const app = express();

  app.disable('x-powered-by');
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, 'views'));
  Object.assign(app.locals, format); // las vistas pueden llamar fmtWhen(), animalTitle(), etc.

  app.use(securityHeaders);
  app.use(express.static(path.join(__dirname, '..', 'public'), { maxAge: '1h' }));
  app.use(express.urlencoded({ extended: false, limit: '20kb' }));
  app.use(session({
    name: 'petcare.sid',
    secret: sessionSecret || 'cambia-este-secreto-antes-de-publicar',
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: 'lax', secure: secureCookies, maxAge: 8 * 60 * 60 * 1000 },
  }));

  app.use((req, res, next) => {
    req.user = null;
    if (req.session.userId) {
      req.user = db.prepare('SELECT id, name, email, role FROM users WHERE id = ?').get(req.session.userId) || null;
    }
    res.locals.user = req.user;
    res.locals.flash = req.session.flash || null;
    delete req.session.flash;
    res.locals.navAction = null;
    res.locals.back = null;
    res.locals.containerClass = '';
    next();
  });
  app.use(csrf);

  app.use(require('./routes/auth')(db));
  app.use(require('./routes/owner')(db));
  app.use(require('./routes/vet')(db));

  app.use((req, res) => {
    res.status(404).render('error', {
      title: 'No encontrado', navbarTitle: 'No encontrado', back: req.user ? (req.user.role === 'veterinario' ? '/veterinario' : '/panel') : '/ingresar',
      message: 'No encontramos lo que buscas. Puede que ya no exista o que no sea tuyo.',
    });
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status || 500;
    if (status >= 500) console.error(err);
    res.status(status).render('error', {
      title: 'Algo salió mal', navbarTitle: 'Algo salió mal', back: req.user ? (req.user.role === 'veterinario' ? '/veterinario' : '/panel') : '/ingresar',
      message: status >= 500 ? 'Ocurrió un error inesperado. Intenta de nuevo en un momento.' : err.message,
    });
  });

  return { app, db };
}

module.exports = { createApp };
