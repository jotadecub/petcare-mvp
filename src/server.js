'use strict';
const { createApp } = require('./app');

const port = Number(process.env.PORT) || 3000;
const production = process.env.NODE_ENV === 'production';

if (!process.env.SESSION_SECRET) {
  console.warn('Aviso: define SESSION_SECRET (ver .env.example). Se usa un valor por defecto solo apto para desarrollo.');
}

const { app } = createApp({
  dbPath: process.env.DB_PATH,
  sessionSecret: process.env.SESSION_SECRET,
  secureCookies: production,
});
if (production) app.set('trust proxy', 1);

app.listen(port, () => console.log(`PetCare Cimitarra en http://localhost:${port}`));
