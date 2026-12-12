'use strict';
// Fechas y etiquetas. Todo se calcula en la zona horaria de Cimitarra (America/Bogota, UTC-5, sin horario de verano).

const TZ = 'America/Bogota';
const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const DAYS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];

const KINDS = { perro: 'Perro', gato: 'Gato', ganado: 'Ganado', otro: 'Otro' };
const LOCATIONS = { casa: 'En casa', finca: 'En finca' };
const MODES = { domicilio: 'Visita a domicilio', consultorio: 'En consultorio' };
const STATUSES = { abierta: 'Abierta', asignada: 'Asignada', atendida: 'Atendida' };

const dtf = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function bogotaParts(date = new Date()) {
  const o = {};
  for (const p of dtf.formatToParts(date)) o[p.type] = p.value;
  const y = +o.year, m = +o.month, d = +o.day, h = +o.hour, mi = +o.minute;
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const pad = (n) => String(n).padStart(2, '0');
  return { y, m, d, h, mi, day, iso: `${y}-${pad(m)}-${pad(d)}T${pad(h)}:${pad(mi)}` };
}

// 'YYYY-MM-DDTHH:MM' (hora local de Bogotá) -> partes
function parseLocal(s) {
  const [, y, m, d, h, mi] = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(s) || [];
  const day = new Date(Date.UTC(+y, +m - 1, +d)).getUTCDay();
  return { y: +y, m: +m, d: +d, h: +h, mi: +mi, day };
}

// 'YYYY-MM-DD HH:MM:SS' (UTC, de CURRENT_TIMESTAMP de SQLite) -> partes en Bogotá
function fromSqliteUtc(s) {
  return bogotaParts(new Date(`${String(s).replace(' ', 'T')}Z`));
}

const dayNumber = (p) => Math.floor(Date.UTC(p.y, p.m - 1, p.d) / 86400000);

function clock(p) {
  const h12 = p.h % 12 === 0 ? 12 : p.h % 12;
  return `${h12}:${String(p.mi).padStart(2, '0')} ${p.h < 12 ? 'a. m.' : 'p. m.'}`;
}

function fmtWhen(s) {
  const p = parseLocal(s);
  const diff = dayNumber(p) - dayNumber(bogotaParts());
  const label = diff === 0 ? 'hoy' : diff === 1 ? 'mañana' : `${DAYS[p.day]} ${p.d} ${MONTHS[p.m - 1]}`;
  return `${label}, ${clock(p)}`;
}

function fmtDate(s) {
  const p = String(s).includes('T') ? parseLocal(s) : fromSqliteUtc(s);
  return `${p.d} ${MONTHS[p.m - 1]} ${p.y}`;
}

function relDay(s) {
  const p = fromSqliteUtc(s);
  const diff = dayNumber(bogotaParts()) - dayNumber(p);
  if (diff <= 0) return 'Hoy';
  if (diff === 1) return 'Ayer';
  return `${p.d} ${MONTHS[p.m - 1]}`;
}

const kindLabel = (k) => KINDS[k] || k;
const modeLabel = (m) => MODES[m] || m;
const statusLabel = (s) => STATUSES[s] || s;
const placeLabel = (location, detail) => (detail ? `${LOCATIONS[location]} · ${detail}` : LOCATIONS[location]);
const animalTitle = (name, kind) => (kind === 'ganado' ? name : `${name} · ${kindLabel(kind)}`);
const animalMeta = (a) => placeLabel(a.location, a.place_detail);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

module.exports = {
  TZ, KINDS, LOCATIONS, MODES, STATUSES,
  bogotaParts, parseLocal, fromSqliteUtc, dayNumber,
  fmtWhen, fmtDate, relDay,
  kindLabel, modeLabel, statusLabel, animalTitle, animalMeta, placeLabel, plural,
};
