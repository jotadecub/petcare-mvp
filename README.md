# PetCare Cimitarra · MVP

Plataforma web para que dueños de mascotas y ganaderos de Cimitarra (Santander) publiquen solicitudes de atención veterinaria y los veterinarios del municipio respondan con propuestas de fecha. Proyecto integrador de *Análisis y Diseño de Sistemas* (Actividad 3 · Sitio Web).

## Requisitos
- Node.js 22.13 o superior (probado en 22 y compatible con 24). No hace falta instalar ninguna base de datos ni compilar nada: usa el módulo `node:sqlite` que ya viene con Node y guarda todo en un archivo local. Puede mostrar un aviso "ExperimentalWarning: SQLite is an experimental feature"; es normal y no afecta el funcionamiento.

## Puesta en marcha
```bash
npm install
npm run seed      # opcional: crea datos de demostración (ficticios)
npm start         # http://localhost:3000
```
Otros comandos: `npm test` (pruebas automáticas), `npm run dev` (reinicio automático), `npm run seed -- --reset` (borra y recrea los datos de demo).

## Cuentas de demostración (tras `npm run seed`)
Contraseña de todas: `Demo1234!`

| Rol | Correo |
|---|---|
| Dueño | alvaro@demo.petcare.co · marta@demo.petcare.co |
| Veterinario | camilo@demo.petcare.co · lucia@demo.petcare.co |

También puedes crear cuentas nuevas desde **Crear cuenta**.

Contraseña: Demo1234!

## Recorrido sugerido (flujo principal)
1. Ingresa como `alvaro@…` → **Panel**: animales, avisos de urgencia.
2. **+** → publica una solicitud (normal o urgente).
3. Cierra sesión, ingresa como `camilo@…` → **Proponer fecha** en la solicitud.
4. Vuelve como `alvaro@…` → **Mis solicitudes** → abre la solicitud → **Aceptar** la propuesta.
5. Ingresa como el veterinario elegido → **Registrar atención**.
6. Como dueño, abre el **historial** del animal: la atención queda registrada.

## Estructura
```
src/
  server.js        arranque (PORT, SESSION_SECRET, DB_PATH)
  app.js           configuración de Express, sesión, CSRF, vistas
  db.js            esquema SQLite
  security.js      hash de contraseñas (scrypt), CSRF, cabeceras (CSP)
  format.js        fechas en hora de Bogotá y etiquetas
  guards.js        control de acceso por rol
  routes/          auth.js · owner.js · vet.js
  views/           plantillas EJS (+ partials/)
public/css/        styles.css  (tokens y componentes del UI Kit de Figma)
scripts/seed.js    datos de demostración
test/              pruebas con node:test
```

## Decisiones técnicas
- **Servidor + HTML (Express + EJS), sin framework de frontend:** el diseño de la Actividad 2 ya es HTML/CSS; las vistas lo reutilizan casi sin cambios. Menos piezas, un solo comando para correrlo.
- **SQLite (`node:sqlite`, incluido en Node):** persistencia real sin servidor aparte ni dependencias nativas (en Windows evita instalar Visual Studio); adecuada para el alcance de un MVP.
- **Sin JavaScript en el navegador:** todo funciona con formularios nativos, lo que reduce la superficie de ataque y funciona en celulares modestos. La CSP lo hace cumplir (`script-src 'none'`).
- **Seguridad básica:** contraseñas con scrypt y sal, token CSRF en cada formulario, sesión regenerada al ingresar, cookies `httpOnly` + `sameSite`, validación en servidor, consultas parametrizadas, escape automático de HTML y verificación de pertenencia en cada consulta.

## Para publicarlo
Define `SESSION_SECRET` (ver `.env.example`), `NODE_ENV=production` detrás de HTTPS y respalda el archivo `data/petcare.db`.

## Limitaciones conocidas del MVP
- Sin recuperación de contraseña ni verificación de correo.
- Sin notificaciones (el dueño ve las propuestas al entrar; no se envían correos ni WhatsApp).
- No hay límite de intentos de inicio de sesión.
- Un dueño solo ve a los veterinarios que proponen; no hay directorio ni calificaciones.
- Las fechas de las propuestas no validan choques de agenda entre solicitudes.
