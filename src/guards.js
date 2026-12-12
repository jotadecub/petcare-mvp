'use strict';

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// Siempre devuelve texto recortado (evita arreglos/objetos que llegan por el body).
const str = (v) => (typeof v === 'string' ? v.trim() : '');

const homeFor = (user) => (user && user.role === 'veterinario' ? '/veterinario' : '/panel');

function requireRole(role) {
  return (req, res, next) => {
    if (!req.user) return res.redirect('/ingresar');
    if (req.user.role !== role) return next(httpError(403, 'No tienes permiso para ver esta página.'));
    next();
  };
}

function guestOnly(req, res, next) {
  if (req.user) return res.redirect(homeFor(req.user));
  next();
}

module.exports = { httpError, asyncHandler, str, homeFor, requireRole, guestOnly };
