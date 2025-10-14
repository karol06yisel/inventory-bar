// app.js (fusionado, SIN .env)
const express = require('express');
const mysql = require('mysql2/promise');
const cors = require('cors');
const session = require('express-session');
const path = require('path');
const nodemailer = require('nodemailer');

////////////////////////////////////////////////////////////////////////////////
// CONFIGURACIÓN (sin .env) — edita lo que necesites
////////////////////////////////////////////////////////////////////////////////
const PORT = 3000;
const SESSION_SECRET = 'asdafghjajnalkam6179811';

const DB = {
  host: 'localhost',
  user: 'root',
  password: '',
  database: 'inventoy_bar',
};

const SMTP = {
  // Opción por servicio (Gmail con contraseña de aplicaciones)
  service: 'gmail',
  auth: {
    user: 'karolmontanez89@gmail.com',
    pass: 'wudx elxl axdl trip', // contraseña de aplicaciones (no la normal)
  },
};

const ADMIN_EMAIL = 'yiselmontanez558@gmail.com'; // destinatario para reset

////////////////////////////////////////////////////////////////////////////////

const app = express();

// -------- Middlewares --------
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cors({ origin: true, credentials: true }));
app.use(
  session({
    secret: SESSION_SECRET,
    resave: false,
    saveUninitialized: true,
    cookie: {
      sameSite: 'lax',
      secure: false, // en local, déjalo false; en prod con HTTPS: true
    },
  })
);

// -------- Static (sirve tu UI) --------
app.use(express.static(path.join(__dirname, 'public')));
app.get('/', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});
app.get('/login', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'login.html'));
});

// -------- Pool MySQL --------
const db = mysql.createPool({
  ...DB,
  waitForConnections: true,
  connectionLimit: 10,
  namedPlaceholders: true,
});

// -------- Init tablas --------
async function initDB() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS roles (
      id INT AUTO_INCREMENT PRIMARY KEY,
      cedula VARCHAR(20) NOT NULL UNIQUE,
      clave VARCHAR(255) NOT NULL,
      rol ENUM('admin','empleado') DEFAULT 'empleado',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);

  // Ampliada para compatibilidad con tu login por JOIN
  await db.query(`
    CREATE TABLE IF NOT EXISTS usuarios (
      id INT AUTO_INCREMENT PRIMARY KEY,
      cedula VARCHAR(20) NULL UNIQUE,
      nombre VARCHAR(100) NOT NULL,
      apellido VARCHAR(100) NULL,
      correo VARCHAR(150) UNIQUE,
      id_roles INT NULL,
      rol ENUM('admin','empleado','paciente') DEFAULT 'empleado',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS productos (
      id INT AUTO_INCREMENT PRIMARY KEY,
      nombre VARCHAR(100) NOT NULL,
      codigo VARCHAR(50) NOT NULL UNIQUE,
      precio DECIMAL(10,2) NOT NULL DEFAULT 0,
      cantidad INT NOT NULL DEFAULT 0,
      fecha_vencimiento DATE NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS proveedores (
      id INT AUTO_INCREMENT PRIMARY KEY,
      nombre VARCHAR(120) NOT NULL UNIQUE,
      contacto VARCHAR(120) NULL,
      producto VARCHAR(120) NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS ventas (
      id INT AUTO_INCREMENT PRIMARY KEY,
      producto VARCHAR(120) NOT NULL,
      cantidad INT NOT NULL DEFAULT 1,
      total DECIMAL(10,2) NOT NULL DEFAULT 0,
      fecha DATE NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);

  // Inventario indexado por nombre de producto (único)
  await db.query(`
    CREATE TABLE IF NOT EXISTS inventario (
      id INT AUTO_INCREMENT PRIMARY KEY,
      producto VARCHAR(120) NOT NULL UNIQUE,
      cantidad INT NOT NULL DEFAULT 0,
      valor DECIMAL(12,2) NOT NULL DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);
}

// Seed admin si roles está vacío
async function seedAdmin() {
  const [r] = await db.query('SELECT COUNT(*) AS c FROM roles');
  if ((r?.[0]?.c || 0) === 0) {
    await db.query(`INSERT INTO roles (cedula, clave, rol) VALUES (?,?,?)`, ['admin', 'admin', 'admin']);
    await db.query(
      `INSERT INTO usuarios (cedula, nombre, apellido, correo, id_roles, rol)
       VALUES (?,?,?,?,?,?)`,
      ['admin', 'Admin', 'Inicial', 'admin@example.com', 1, 'admin']
    );
    console.log('Usuario inicial admin/admin creado.');
  }
}

// -------- Nodemailer --------
const transporter = nodemailer.createTransport(SMTP);

// -------- Helpers Inventario --------
async function upsertInventario(nombre, cantidad, precio, connOrPool = db) {
  const cant = Number(cantidad) || 0;
  const prec = Number(precio) || 0;
  const valor = cant * prec;
  await connOrPool.query(
    `INSERT INTO inventario (producto, cantidad, valor)
     VALUES (?,?,?)
     ON DUPLICATE KEY UPDATE cantidad=VALUES(cantidad), valor=VALUES(valor)`,
    [nombre, cant, valor]
  );
}

async function syncInventarioDespuesDeProducto(prevNombre, prod, connOrPool = db) {
  if (prevNombre && prevNombre !== prod.nombre) {
    await connOrPool.query('DELETE FROM inventario WHERE producto=?', [prevNombre]);
  }
  await upsertInventario(prod.nombre, prod.cantidad, prod.precio, connOrPool);
}

// ===================== AUTH =====================
app.post('/login', async (req, res) => {
  const { cedula, password } = req.body || {};
  if (!cedula || !password)
    return res.status(400).json({ success: false, mensaje: 'Faltan datos.' });

  try {
    // A) JOIN roles+usuarios por cédula (tu flujo original)
    const [joinRows] = await db.query(
      `
      SELECT r.id AS id_rol, r.cedula, r.rol, r.clave,
             u.id AS id_usuario, u.nombre, u.apellido, u.id_roles
      FROM roles r
      INNER JOIN usuarios u ON u.cedula = r.cedula
      WHERE r.cedula = ? AND r.clave = ?
      `,
      [cedula, password]
    );

    if (joinRows.length > 0) {
      const u = joinRows[0];
      const idRoles = u.id_roles ?? (u.rol === 'admin' ? 1 : 2);
      req.session.user = { cedula: u.cedula, rol: u.rol, id_roles: idRoles, nombre: u.nombre };

      let redireccion = '';
      if (idRoles === 1) redireccion = 'pantallaadmin.html';
      else if (idRoles === 2) redireccion = 'pantallaempleado.html';

      return res.status(200).json({
        success: true,
        mensaje: 'Inicio de sesión correcto',
        cedula: u.cedula,
        nombre: u.nombre,
        rol: idRoles,
        redireccion,
      });
    }

    // B) Fallback: solo tabla roles
    const [rows] = await db.query('SELECT id, cedula, rol FROM roles WHERE cedula = ? AND clave = ?', [
      cedula,
      password,
    ]);
    if (rows.length) {
      const x = rows[0];
      req.session.user = { id: x.id, cedula: x.cedula, rol: x.rol };
      return res.json({
        success: true,
        mensaje: 'Inicio de sesión correcto',
        id: x.id,
        cedula: x.cedula,
        rol: x.rol,
      });
    }

    res.status(401).json({ success: false, mensaje: 'Usuario o clave incorrectos' });
  } catch (e) {
    console.error(e);
    res.status(500).json({ success: false, mensaje: 'Error en la base de datos' });
  }
});

app.post('/logout', (req, res) => {
  req.session.destroy(() => res.json({ success: true }));
});

// -------- Reset password (envía al admin) --------
app.post('/api/reset-solicitud', async (req, res) => {
  const { cedula } = req.body || {};
  if (!cedula) return res.json({ success: false, message: 'Falta cédula.' });

  try {
    const [rows] = await db.query(
      `
      SELECT u.nombre, u.apellido, r.cedula
      FROM roles r
      INNER JOIN usuarios u ON u.cedula = r.cedula
      WHERE r.cedula = ?
      `,
      [cedula]
    );

    if (rows.length === 0) {
      return res.json({ success: false, message: '❌ La cédula no existe o no tiene usuario asociado.' });
    }

    const usuario = rows[0];
    const nuevaClave = Math.floor(10000 + Math.random() * 90000).toString();

    await db.query('UPDATE roles SET clave = ? WHERE cedula = ?', [nuevaClave, cedula]);

    await transporter.sendMail({
      from: `"Inventory Bar" <${SMTP.auth.user}>`,
      to: ADMIN_EMAIL,
      subject: '🔐 Solicitud de restablecimiento de contraseña',
      text: `
El usuario ${usuario.nombre || ''} ${usuario.apellido || ''} (Cédula: ${usuario.cedula}) ha solicitado restablecer su contraseña.

✅ Nueva contraseña temporal generada: ${nuevaClave}

📢 Recuerde comunicar al usuario la nueva clave para su ingreso al sistema.
      `,
    });

    res.json({ success: true, message: '✅ Contraseña temporal enviada al administrador.' });
  } catch (error) {
    console.error('Error al procesar solicitud:', error);
    res.status(500).json({ success: false, message: 'Error interno del servidor.' });
  }
});

// ===================== PRODUCTOS (con alias /api/...) =====================
const listProductos = async (_req, res) => {
  try {
    const [rows] = await db.query(`
      SELECT id, nombre, codigo, precio, cantidad,
             DATE_FORMAT(fecha_vencimiento, '%Y-%m-%d') AS fechaVencimiento
      FROM productos ORDER BY id DESC
    `);
    res.json(rows);
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: 'DB error' });
  }
};

const createOrUpsertProducto = async (req, res) => {
  const { nombre, codigo, precio, cantidad } = req.body || {};
  const fv = req.body?.fecha_vencimiento ?? req.body?.fechaVencimiento ?? null;
  if (!nombre || !codigo) return res.status(400).json({ message: 'nombre y codigo son obligatorios' });

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    const [[prev]] = await conn.query('SELECT nombre FROM productos WHERE codigo=? FOR UPDATE', [codigo]);
    const prevNombre = prev?.nombre || null;

    await conn.query(
      `
      INSERT INTO productos (nombre, codigo, precio, cantidad, fecha_vencimiento)
      VALUES (?,?,?,?,?)
      ON DUPLICATE KEY UPDATE
        nombre=VALUES(nombre),
        precio=VALUES(precio),
        cantidad=VALUES(cantidad),
        fecha_vencimiento=VALUES(fecha_vencimiento)
      `,
      [nombre, codigo, Number(precio) || 0, Number(cantidad) || 0, fv]
    );

    const [[prod]] = await conn.query(
      `
      SELECT id, nombre, codigo, precio, cantidad,
             DATE_FORMAT(fecha_vencimiento, '%Y-%m-%d') AS fechaVencimiento
      FROM productos WHERE codigo=?`,
      [codigo]
    );

    await syncInventarioDespuesDeProducto(prevNombre, prod, conn);

    await conn.commit();
    res.status(201).json(prod);
  } catch (e) {
    await conn.rollback();
    console.error(e);
    res.status(500).json({ message: 'DB error' });
  } finally {
    conn.release();
  }
};

const updateProductoById = async (req, res) => {
  const { id } = req.params;
  const { nombre, codigo, precio, cantidad } = req.body || {};
  const fv = req.body?.fecha_vencimiento ?? req.body?.fechaVencimiento ?? null;

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    const [[prev]] = await conn.query('SELECT nombre FROM productos WHERE id=? FOR UPDATE', [id]);
    const prevNombre = prev?.nombre || null;

    await conn.query(
      `UPDATE productos SET nombre=?, codigo=?, precio=?, cantidad=?, fecha_vencimiento=? WHERE id=?`,
      [nombre, codigo, Number(precio) || 0, Number(cantidad) || 0, fv, id]
    );

    const [[prod]] = await conn.query(
      `
      SELECT id, nombre, codigo, precio, cantidad,
             DATE_FORMAT(fecha_vencimiento, '%Y-%m-%d') AS fechaVencimiento
      FROM productos WHERE id=?`,
      [id]
    );

    await syncInventarioDespuesDeProducto(prevNombre, prod, conn);

    await conn.commit();
    res.json(prod);
  } catch (e) {
    await conn.rollback();
    console.error(e);
    res.status(500).json({ message: 'DB error' });
  } finally {
    conn.release();
  }
};

const deleteProductoById = async (req, res) => {
  const { id } = req.params;
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [[prod]] = await conn.query(`SELECT nombre FROM productos WHERE id=?`, [id]);
    await conn.query('DELETE FROM productos WHERE id=?', [id]);
    if (prod?.nombre) await conn.query('DELETE FROM inventario WHERE producto=?', [prod.nombre]);
    await conn.commit();
    res.json({ success: true });
  } catch (e) {
    await conn.rollback();
    console.error(e);
    res.status(500).json({ message: 'DB error' });
  } finally {
    conn.release();
  }
};

const deleteProductoByCodigo = async (req, res) => {
  const { codigo } = req.params;
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [[prod]] = await conn.query(`SELECT nombre FROM productos WHERE codigo=?`, [codigo]);
    await conn.query('DELETE FROM productos WHERE codigo=?', [codigo]);
    if (prod?.nombre) await conn.query('DELETE FROM inventario WHERE producto=?', [prod.nombre]);
    await conn.commit();
    res.json({ success: true });
  } catch (e) {
    await conn.rollback();
    console.error(e);
    res.status(500).json({ message: 'DB error' });
  } finally {
    conn.release();
  }
};

// Endpoints + alias
app.get('/productos', listProductos);
app.post('/productos', createOrUpsertProducto);
app.put('/productos/:id', updateProductoById);
app.delete('/productos/:id', deleteProductoById);
app.delete('/productos/code/:codigo', deleteProductoByCodigo);

app.get('/api/productos', listProductos);
app.post('/api/productos', createOrUpsertProducto);
app.put('/api/productos/:id', updateProductoById);
app.delete('/api/productos/:id', deleteProductoById);

// ===================== USUARIOS =====================
app.get('/users', async (_req, res) => {
  try {
    const [rows] = await db.query(
      `SELECT id, cedula, nombre, apellido, correo, id_roles, rol FROM usuarios ORDER BY id DESC`
    );
    res.json(rows);
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: 'DB error' });
  }
});

app.post('/users', async (req, res) => {
  const { cedula, nombre, apellido, correo, id_roles, rol } = req.body || {};
  if (!nombre) return res.status(400).json({ message: 'nombre es obligatorio' });
  try {
    await db.query(
      `
      INSERT INTO usuarios (cedula, nombre, apellido, correo, id_roles, rol)
      VALUES (?,?,?,?,?,?)
      ON DUPLICATE KEY UPDATE
        nombre=VALUES(nombre),
        apellido=VALUES(apellido),
        correo=IFNULL(VALUES(correo), correo),
        id_roles=VALUES(id_roles),
        rol=VALUES(rol)
      `,
      [cedula || null, nombre, apellido || null, correo || null, id_roles || null, rol || 'empleado']
    );
    const [rows] = await db.query(
      `SELECT id, cedula, nombre, apellido, correo, id_roles, rol FROM usuarios
       WHERE ${cedula ? 'cedula=?' : 'nombre=?'} LIMIT 1`,
      [cedula || nombre]
    );
    res.status(201).json(rows[0]);
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: 'DB error' });
  }
});

app.put('/users/:id', async (req, res) => {
  const { id } = req.params;
  const { cedula, nombre, apellido, correo, id_roles, rol } = req.body || {};
  try {
    await db.query(
      `UPDATE usuarios SET cedula=?, nombre=?, apellido=?, correo=?, id_roles=?, rol=? WHERE id=?`,
      [cedula || null, nombre, apellido || null, correo || null, id_roles || null, rol || 'empleado', id]
    );
    const [rows] = await db.query(
      `SELECT id, cedula, nombre, apellido, correo, id_roles, rol FROM usuarios WHERE id=?`,
      [id]
    );
    res.json(rows[0]);
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: 'DB error' });
  }
});

app.delete('/users/:id', async (req, res) => {
  try {
    await db.query(`DELETE FROM usuarios WHERE id=?`, [req.params.id]);
    res.json({ success: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: 'DB error' });
  }
});

// ===================== PROVEEDORES =====================
app.get('/suppliers', async (_req, res) => {
  try {
    const [rows] = await db.query(`SELECT id,nombre,contacto,producto FROM proveedores ORDER BY id DESC`);
    res.json(rows);
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: 'DB error' });
  }
});
app.post('/suppliers', async (req, res) => {
  const { nombre, contacto, producto } = req.body || {};
  if (!nombre) return res.status(400).json({ message: 'nombre es obligatorio' });
  try {
    await db.query(
      `
      INSERT INTO proveedores (nombre,contacto,producto)
      VALUES (?,?,?)
      ON DUPLICATE KEY UPDATE contacto=VALUES(contacto), producto=VALUES(producto)
      `,
      [nombre, contacto || null, producto || null]
    );
    const [rows] = await db.query(`SELECT id,nombre,contacto,producto FROM proveedores WHERE nombre=?`, [nombre]);
    res.status(201).json(rows[0]);
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: 'DB error' });
  }
});
app.put('/suppliers/:id', async (req, res) => {
  const { id } = req.params;
  const { nombre, contacto, producto } = req.body || {};
  try {
    await db.query(`UPDATE proveedores SET nombre=?, contacto=?, producto=? WHERE id=?`, [
      nombre,
      contacto || null,
      producto || null,
      id,
    ]);
    const [rows] = await db.query(`SELECT id,nombre,contacto,producto FROM proveedores WHERE id=?`, [id]);
    res.json(rows[0]);
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: 'DB error' });
  }
});
app.delete('/suppliers/:id', async (req, res) => {
  try {
    await db.query(`DELETE FROM proveedores WHERE id=?`, [req.params.id]);
    res.json({ success: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: 'DB error' });
  }
});

// ===================== VENTAS =====================
app.get('/sales', async (_req, res) => {
  try {
    const [rows] = await db.query(
      `SELECT id,producto,cantidad,total,DATE_FORMAT(fecha,'%Y-%m-%d') AS fecha FROM ventas ORDER BY id DESC`
    );
    res.json(rows);
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: 'DB error' });
  }
});

app.post('/sales', async (req, res) => {
  const { producto, cantidad, total, fecha } = req.body || {};
  if (!producto || !fecha) return res.status(400).json({ message: 'producto y fecha son obligatorios' });
  try {
    const [r] = await db.query(`INSERT INTO ventas (producto,cantidad,total,fecha) VALUES (?,?,?,?)`, [
      producto,
      Number(cantidad) || 0,
      Number(total) || 0,
      fecha,
    ]);
    const [rows] = await db.query(
      `SELECT id,producto,cantidad,total,DATE_FORMAT(fecha,'%Y-%m-%d') AS fecha FROM ventas WHERE id=?`,
      [r.insertId]
    );
    res.status(201).json(rows[0]);
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: 'DB error' });
  }
});

app.put('/sales/:id', async (req, res) => {
  const { id } = req.params;
  const { producto, cantidad, total, fecha } = req.body || {};
  try {
    await db.query(`UPDATE ventas SET producto=?, cantidad=?, total=?, fecha=? WHERE id=?`, [
      producto,
      Number(cantidad) || 0,
      Number(total) || 0,
      fecha,
      id,
    ]);
    const [rows] = await db.query(
      `SELECT id,producto,cantidad,total,DATE_FORMAT(fecha,'%Y-%m-%d') AS fecha FROM ventas WHERE id=?`,
      [id]
    );
    res.json(rows[0]);
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: 'DB error' });
  }
});

app.delete('/sales/:id', async (req, res) => {
  try {
    await db.query(`DELETE FROM ventas WHERE id=?`, [req.params.id]);
    res.json({ success: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: 'DB error' });
  }
});

// Checkout con control de stock y transacción
app.post('/sales/checkout', async (req, res) => {
  const { fecha, items } = req.body || {};
  if (!fecha || !Array.isArray(items) || !items.length) {
    return res.status(400).json({ message: 'fecha e items son obligatorios' });
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    const ids = items.map((i) => Number(i.idProducto)).filter(Boolean);
    if (!ids.length) throw new Error('Items inválidos');

    const placeholders = ids.map(() => '?').join(',');
    const [prods] = await conn.query(
      `SELECT id, nombre, codigo, precio, cantidad, fecha_vencimiento
       FROM productos WHERE id IN (${placeholders}) FOR UPDATE`,
      ids
    );
    const map = new Map(prods.map((p) => [Number(p.id), p]));

    for (const it of items) {
      const p = map.get(Number(it.idProducto));
      if (!p) throw new Error(`Producto no encontrado (id ${it.idProducto})`);
      const reqQty = Number(it.cantidad) || 0;
      if (reqQty <= 0) throw new Error(`Cantidad inválida para ${p.nombre}`);
      if (reqQty > Number(p.cantidad || 0))
        throw new Error(`Stock insuficiente para ${p.nombre}. Disponible: ${p.cantidad}`);
    }

    for (const it of items) {
      const p = map.get(Number(it.idProducto));
      const reqQty = Number(it.cantidad);
      const total = (Number(p.precio) || 0) * reqQty;

      await conn.query(`INSERT INTO ventas (producto, cantidad, total, fecha) VALUES (?,?,?,?)`, [
        p.nombre,
        reqQty,
        total,
        fecha,
      ]);

      const nuevaCant = Number(p.cantidad) - reqQty;
      await conn.query(`UPDATE productos SET cantidad=? WHERE id=?`, [nuevaCant, p.id]);

      await upsertInventario(p.nombre, nuevaCant, p.precio, conn);
    }

    await conn.commit();
    res.json({ success: true });
  } catch (e) {
    await conn.rollback();
    console.error(e);
    res.status(500).json({ message: e.message || 'Error en checkout' });
  } finally {
    conn.release();
  }
});

// ===================== INVENTARIO (con alias /api/...) =====================
const listInventario = async (_req, res) => {
  try {
    const [rows] = await db.query(`SELECT id,producto,cantidad,valor FROM inventario ORDER BY id DESC`);
    res.json(rows);
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: 'DB error' });
  }
};

app.get('/inventory', listInventario);
app.get('/api/inventario', listInventario);

// -------- Start --------
initDB()
  .then(seedAdmin)
  .then(() => {
    app.listen(PORT, () => console.log(`🚀 Servidor corriendo en http://localhost:${PORT}`));
  })
  .catch((e) => {
    console.error('Error iniciando la app:', e);
    process.exit(1);
  });
