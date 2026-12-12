'use strict';
// Datos de demostración (ficticios) para probar el MVP. Uso: npm run seed
// Es idempotente: si ya existen usuarios no hace nada, salvo con --reset (borra todo y vuelve a crear).
const path = require('path');
const { openDb } = require('../src/db');
const { hashPassword } = require('../src/security');
const { bogotaParts } = require('../src/format');

const DEMO_PASSWORD = 'Demo1234!';

const pad = (n) => String(n).padStart(2, '0');
// Marca de tiempo UTC al estilo SQLite, hace `days` días.
const utcAgo = (days, hour = 15) => {
  const d = new Date(Date.now() - days * 86400000);
  d.setUTCHours(hour, 0, 0, 0);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:00:00`;
};
// 'YYYY-MM-DDTHH:MM' en hora de Bogotá, dentro de `days` días.
const localIn = (days, h, mi = 0) => {
  const b = bogotaParts(new Date(Date.now() + days * 86400000));
  return `${b.y}-${pad(b.m)}-${pad(b.d)}T${pad(h)}:${pad(mi)}`;
};

function seed(db) {
  const hash = hashPassword(DEMO_PASSWORD);
  const user = db.prepare('INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)');
  const animal = db.prepare('INSERT INTO animals (owner_id, name, kind, location, place_detail, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const request = db.prepare('INSERT INTO requests (animal_id, owner_id, reason, urgency, status, created_at) VALUES (?, ?, ?, ?, ?, ?)');
  const proposal = db.prepare('INSERT INTO proposals (request_id, vet_id, proposed_at, mode, message, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const treatment = db.prepare('INSERT INTO treatments (request_id, animal_id, vet_id, summary, treatment, attended_at) VALUES (?, ?, ?, ?, ?, ?)');

  db.transaction(() => {
    const alvaro = user.run('Álvaro Ramírez', 'alvaro@demo.petcare.co', hash, 'dueno').lastInsertRowid;
    const marta = user.run('Marta Ortiz', 'marta@demo.petcare.co', hash, 'dueno').lastInsertRowid;
    const camilo = user.run('Dr. Camilo Reyes', 'camilo@demo.petcare.co', hash, 'veterinario').lastInsertRowid;
    const lucia = user.run('Dra. Lucía Peña', 'lucia@demo.petcare.co', hash, 'veterinario').lastInsertRowid;

    const firulais = animal.run(alvaro, 'Firulais', 'perro', 'casa', 'Vereda La Unión', '3 años', utcAgo(400)).lastInsertRowid;
    const michi = animal.run(alvaro, 'Michi', 'gato', 'casa', 'Casco urbano', '', utcAgo(400)).lastInsertRowid;
    const lote = animal.run(alvaro, 'Lote 40 novillos', 'ganado', 'finca', 'Finca La Esperanza', 'Cebú, engorde', utcAgo(300)).lastInsertRowid;
    const luna = animal.run(marta, 'Luna', 'perro', 'casa', 'Barrio El Centro', '', utcAgo(200)).lastInsertRowid;

    // Historial de Firulais (solicitudes ya atendidas)
    const hist = [
      [firulais, alvaro, 'Revisión de rutina', 'Revisión de rutina', 'Sin hallazgos. Control en 6 meses.', lucia, 387],
      [firulais, alvaro, 'Vacuna antirrábica anual', 'Vacuna antirrábica anual', 'Aplicada. Próxima dosis en un año.', lucia, 283],
      [firulais, alvaro, 'Decaimiento', 'Consulta por decaimiento', 'Desparasitación', camilo, 90],
      [lote, alvaro, 'Vacunación anual', 'Vacunación contra aftosa y brucelosis', 'Lote completo vacunado.', camilo, 40],
      [luna, marta, 'Cojea de una pata', 'Esguince leve', 'Reposo y antiinflamatorio por 5 días.', lucia, 12],
    ];
    for (const [a, o, reason, summary, tr, vet, days] of hist) {
      const r = request.run(a, o, reason, 'normal', 'atendida', utcAgo(days + 2)).lastInsertRowid;
      proposal.run(r, vet, localIn(-days, 9), 'domicilio', '', 'aceptada', utcAgo(days + 1));
      treatment.run(r, a, vet, summary, tr, utcAgo(days));
    }

    // Solicitud urgente abierta, con una propuesta pendiente de Camilo
    const urg = request.run(firulais, alvaro, 'Decaído, sin comer hace 2 días', 'urgente', 'abierta', utcAgo(0, 12)).lastInsertRowid;
    proposal.run(urg, camilo, localIn(1, 8), 'domicilio', 'Puedo ir apenas termine mi ronda.', 'pendiente', utcAgo(0, 13));

    // Solicitud abierta sin propuestas
    request.run(michi, alvaro, 'Revisión de rutina y vacunas', 'normal', 'abierta', utcAgo(1));

    // Solicitud asignada a Lucía (para probar "Registrar atención")
    const asg = request.run(lote, alvaro, 'Control de vacunación anual', 'normal', 'asignada', utcAgo(3)).lastInsertRowid;
    proposal.run(asg, lucia, localIn(1, 9), 'domicilio', 'Llevo el biológico y registro el lote.', 'aceptada', utcAgo(2));
    proposal.run(asg, camilo, localIn(2, 10), 'domicilio', '', 'rechazada', utcAgo(2));

    // Otra solicitud abierta de otro dueño
    request.run(luna, marta, 'Pérdida de apetito', 'normal', 'abierta', utcAgo(0, 14));
  })();
}

module.exports = { seed, DEMO_PASSWORD };

if (require.main === module) {
  const file = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'petcare.db');
  const db = openDb(file);
  if (process.argv.includes('--reset')) {
    db.exec('DELETE FROM treatments; DELETE FROM proposals; DELETE FROM requests; DELETE FROM animals; DELETE FROM users;');
  }
  if (db.prepare('SELECT COUNT(*) AS c FROM users').get().c > 0) {
    console.log('La base ya tiene datos. Usa "npm run seed -- --reset" para reiniciarla.');
  } else {
    seed(db);
    console.log(`Datos de demostración creados. Contraseña de todas las cuentas: ${DEMO_PASSWORD}`);
  }
}
