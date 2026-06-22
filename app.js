// app.js (fusionado, SIN .env) — CORREGIDO EMPLEADO + LOTES + FEFO + SESIÓN
const express = require("express");
const mysql = require("mysql2/promise");
const cors = require("cors");
const session = require("express-session");
const path = require("path");
const nodemailer = require("nodemailer");

////////////////////////////////////////////////////////////////////////////////
// CONFIGURACIÓN (sin .env) — edita lo que necesites
////////////////////////////////////////////////////////////////////////////////
const PORT = 3000;
const SESSION_SECRET = "asdafghjajnalkam6179811";

// ⚠️ Revisa este nombre.
// Si en phpMyAdmin tu BD real se llama "inventory_bar", cámbialo aquí.
// Si realmente la tienes como "inventoy_bar", déjalo así.
const DB = {
  host: "localhost",
  user: "root",
  password: "",
  database: "inventoy_bar",
};

const SMTP = {
  service: "gmail",
  auth: {
    user: "karolmontanez89@gmail.com",
    pass: "wudx elxl axdl trip",
  },
};

const ADMIN_EMAIL = "yiselmontanez558@gmail.com";

////////////////////////////////////////////////////////////////////////////////

const app = express();

// -------- Middlewares base --------
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cors({ origin: true, credentials: true }));

app.use(
  session({
    secret: SESSION_SECRET,
    resave: false,
    saveUninitialized: true,
    cookie: {
      sameSite: "lax",
      secure: false,
    },
  })
);

////////////////////////////////////////////////////////////////////////////////
// MIDDLEWARES DE ACCESO
////////////////////////////////////////////////////////////////////////////////
function requireLogin(req, res, next) {
  if (!req.session.user) {
    return res.status(401).json({ message: "Debes iniciar sesión." });
  }
  next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    const rol = req.session?.user?.rol;
    if (!rol || !roles.includes(rol)) {
      return res.status(403).json({ message: "No tienes permisos para esta acción." });
    }
    next();
  };
}

function requireAdminOrOverride(req, res, next) {
  const user = req.session.user;
  const ahora = Date.now();

  if (user && user.rol === "admin") return next();
  if (req.session.adminOverrideUntil && req.session.adminOverrideUntil > ahora) return next();

  return res.status(403).json({
    message: "Acción restringida: requiere autorización de un administrador."
  });
}

app.get("/session", (req, res) => {
  if (!req.session.user) return res.json({ success: false });
  res.json({ success: true, usuario: req.session.user });
});

// -------- Static (sirve tu UI) --------
app.use(express.static(path.join(__dirname, "public")));
app.get("/", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
app.get("/login", (_req, res) => res.sendFile(path.join(__dirname, "public", "login.html")));

// -------- Pool MySQL (ÚNICO) --------
const db = mysql.createPool({
  ...DB,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
});

// -------- Nodemailer --------
const transporter = nodemailer.createTransport(SMTP);

////////////////////////////////////////////////////////////////////////////////
// HELPERS DB: asegurar columnas sin romper si ya existen
////////////////////////////////////////////////////////////////////////////////
async function columnExists(table, column) {
  const [rows] = await db.query(
    `
    SELECT 1 AS ok
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?
    LIMIT 1
    `,
    [DB.database, table, column]
  );
  return rows.length > 0;
}

async function ensureColumn(table, column, definitionSql) {
  const exists = await columnExists(table, column);
  if (!exists) {
    await db.query(`ALTER TABLE \`${table}\` ADD COLUMN ${definitionSql}`);
    console.log(`✅ Columna agregada: ${table}.${column}`);
  }
}

////////////////////////////////////////////////////////////////////////////////
// INIT TABLAS
////////////////////////////////////////////////////////////////////////////////
async function initDB() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS movimientos_inventario (
      id INT AUTO_INCREMENT PRIMARY KEY,
      producto_id INT NOT NULL,
      tipo ENUM('entrada','salida') NOT NULL,
      cantidad INT NOT NULL,
      motivo VARCHAR(255) NULL,
      usuario_id INT NULL,
      usuario_nombre VARCHAR(150) NULL,
      fecha DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS auditoria (
      id INT AUTO_INCREMENT PRIMARY KEY,
      fecha TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      usuario VARCHAR(150) NULL,
      modulo VARCHAR(50) NOT NULL,
      accion VARCHAR(50) NOT NULL,
      descripcion TEXT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS roles (
      id INT AUTO_INCREMENT PRIMARY KEY,
      cedula VARCHAR(20) NOT NULL UNIQUE,
      clave VARCHAR(255) NOT NULL,
      rol ENUM('admin','empleado') DEFAULT 'empleado',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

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
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS productos (
      id INT AUTO_INCREMENT PRIMARY KEY,
      nombre VARCHAR(100) NOT NULL,
      codigo VARCHAR(50) NOT NULL UNIQUE,
      precio DECIMAL(10,3) NOT NULL DEFAULT 0,
      cantidad INT NOT NULL DEFAULT 0,
      fecha_vencimiento DATE NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS proveedores (
      id INT AUTO_INCREMENT PRIMARY KEY,
      nombre VARCHAR(120) NOT NULL UNIQUE,
      contacto VARCHAR(120) NULL,
      producto VARCHAR(120) NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS ventas (
      id INT AUTO_INCREMENT PRIMARY KEY,
      producto VARCHAR(120) NOT NULL,
      cantidad INT NOT NULL DEFAULT 1,
      total DECIMAL(10,3) NOT NULL DEFAULT 0,
      fecha DATE NOT NULL,
      usuario_id INT NULL,
      usuario_nombre VARCHAR(150) NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS inventario (
      id INT AUTO_INCREMENT PRIMARY KEY,
      producto VARCHAR(120) NOT NULL UNIQUE,
      cantidad INT NOT NULL DEFAULT 0,
      valor DECIMAL(12,3) NOT NULL DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS lotes (
      id INT AUTO_INCREMENT PRIMARY KEY,
      producto_id INT NOT NULL,
      numero_lote VARCHAR(50) NOT NULL,
      fecha_vencimiento DATE NOT NULL,
      cantidad_inicial INT NOT NULL,
      cantidad_actual INT NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX (producto_id),
      CONSTRAINT fk_lotes_producto
        FOREIGN KEY (producto_id) REFERENCES productos(id)
        ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  // Por seguridad, si usas esta ruta y la tabla no existe, la dejamos creada.
  await db.query(`
    CREATE TABLE IF NOT EXISTS detalle_licor (
      id INT AUTO_INCREMENT PRIMARY KEY,
      producto_id INT NOT NULL UNIQUE,
      capacidad_ml DECIMAL(10,2) NULL,
      ml_por_trago DECIMAL(10,2) NULL,
      precio_trago DECIMAL(10,2) NULL,
      tipo_presentacion VARCHAR(100) NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      CONSTRAINT fk_detalle_licor_producto
        FOREIGN KEY (producto_id) REFERENCES productos(id)
        ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  // Columnas extra usadas por el frontend/backend
  await ensureColumn("productos", "lote", "`lote` VARCHAR(50) NULL AFTER `cantidad`");

  await ensureColumn("movimientos_inventario", "lote", "`lote` VARCHAR(50) NULL AFTER `motivo`");
  await ensureColumn(
    "movimientos_inventario",
    "fecha_vencimiento_lote",
    "`fecha_vencimiento_lote` DATE NULL AFTER `lote`"
  );
  await ensureColumn(
    "movimientos_inventario",
    "lote_id",
    "`lote_id` INT NULL AFTER `fecha_vencimiento_lote`"
  );

  // ✅ Estas faltaban para FEFO en ventas
  await ensureColumn("ventas", "lote", "`lote` VARCHAR(50) NULL AFTER `usuario_nombre`");
  await ensureColumn("ventas", "lote_id", "`lote_id` INT NULL AFTER `lote`");
  await ensureColumn(
    "ventas",
    "fecha_vencimiento_lote",
    "`fecha_vencimiento_lote` DATE NULL AFTER `lote_id`"
  );
}

////////////////////////////////////////////////////////////////////////////////
// Seed admin si roles está vacío
////////////////////////////////////////////////////////////////////////////////
async function seedAdmin() {
  const [r] = await db.query("SELECT COUNT(*) AS c FROM roles");
  if ((r?.[0]?.c || 0) === 0) {
    await db.query(
      `INSERT INTO roles (cedula, clave, rol) VALUES (?,?,?)`,
      ["admin", "admin", "admin"]
    );

    await db.query(
      `INSERT INTO usuarios (cedula, nombre, apellido, correo, id_roles, rol)
       VALUES (?,?,?,?,?,?)`,
      ["admin", "Admin", "Inicial", "admin@example.com", 1, "admin"]
    );

    console.log("✅ Usuario inicial admin/admin creado.");
  }
}

////////////////////////////////////////////////////////////////////////////////
// HELPERS INVENTARIO + AUDITORÍA
////////////////////////////////////////////////////////////////////////////////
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

async function registrarAuditoria(req, modulo, accion, descripcion, connOrPool = db) {
  const user = req.session.user || {};
  const etiquetaUsuario = (user.cedula || user.nombre)
    ? `${user.cedula || ""} ${user.nombre || ""}`.trim()
    : "Sistema";

  await connOrPool.query(
    `INSERT INTO auditoria (usuario, modulo, accion, descripcion) VALUES (?,?,?,?)`,
    [etiquetaUsuario, modulo, accion, descripcion || null]
  );
}

async function syncInventarioDespuesDeProducto(prevNombre, prod, connOrPool = db) {
  if (prevNombre && prevNombre !== prod.nombre) {
    await connOrPool.query("DELETE FROM inventario WHERE producto=?", [prevNombre]);
  }
  await upsertInventario(prod.nombre, prod.cantidad, prod.precio, connOrPool);
}

async function syncProductoConLotes(conn, productoId) {
  const [[prod]] = await conn.query(
    `SELECT id, nombre, precio
     FROM productos
     WHERE id = ?
     LIMIT 1`,
    [productoId]
  );

  if (!prod) return null;

  const [[sumRow]] = await conn.query(
    `SELECT COALESCE(SUM(cantidad_actual), 0) AS total
     FROM lotes
     WHERE producto_id = ?`,
    [productoId]
  );

  const total = Number(sumRow?.total || 0);

  await conn.query(
    `UPDATE productos
     SET cantidad = ?
     WHERE id = ?`,
    [total, productoId]
  );

  await upsertInventario(prod.nombre, total, prod.precio, conn);
  return { ...prod, cantidad: total };
}

app.post("/login", async (req, res) => {
  const { cedula, password } = req.body || {};
  if (!cedula || !password) {
    return res.status(400).json({ success: false, mensaje: "Faltan datos." });
  }

  try {
    const [joinRows] = await db.query(
      `
      SELECT 
        r.id        AS id_rol,
        r.cedula    AS cedula,
        r.rol       AS rol,
        r.clave     AS clave,
        u.id        AS id_usuario,
        u.nombre    AS nombre,
        u.apellido  AS apellido,
        u.correo    AS correo
      FROM roles r
      INNER JOIN usuarios u ON u.cedula = r.cedula
      WHERE r.cedula = ? AND r.clave = ?
      `,
      [cedula, password]
    );

    if (!joinRows.length) {
      return res.status(401).json({
        success: false,
        mensaje: "Usuario o contraseña incorrectas.",
      });
    }

    const u = joinRows[0];
    const redireccion = u.rol === "admin" ? "pantallaadmin.html" : "pantallaempleado.html";

    req.session.user = {
      id: u.id_usuario,
      cedula: u.cedula,
      nombre: u.nombre,
      apellido: u.apellido,
      correo: u.correo,
      rol: u.rol,
    };

    req.session.adminOverrideUntil = null;

    return res.status(200).json({
      success: true,
      mensaje: "Inicio de sesión correcto",
      rol: u.rol,
      redireccion,
      usuario: req.session.user,
    });
  } catch (error) {
    console.error("Error en /login:", error);
    return res.status(500).json({ success: false, mensaje: "Error interno del servidor." });
  }
});

app.post("/logout", requireLogin, (req, res) => {
  req.session.destroy(() => res.json({ success: true }));
});

// Reset password
app.post("/api/reset-solicitud", async (req, res) => {
  const { cedula } = req.body || {};
  if (!cedula) return res.json({ success: false, message: "Falta cédula." });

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

    if (!rows.length) {
      return res.json({
        success: false,
        message: "❌ La cédula no existe o no tiene usuario asociado.",
      });
    }

    const usuario = rows[0];
    const nuevaClave = Math.floor(10000 + Math.random() * 90000).toString();

    await db.query("UPDATE roles SET clave = ? WHERE cedula = ?", [nuevaClave, cedula]);

    await transporter.sendMail({
      from: `"Inventory Bar" <${SMTP.auth.user}>`,
      to: ADMIN_EMAIL,
      subject: "🔐 Solicitud de restablecimiento de contraseña",
      text: `Usuario ${usuario.nombre || ""} ${usuario.apellido || ""} (Cédula: ${usuario.cedula}) solicitó reset.\nNueva clave temporal: ${nuevaClave}`,
    });

    res.json({ success: true, message: "✅ Contraseña temporal enviada al administrador." });
  } catch (error) {
    console.error("Error al procesar solicitud:", error);
    res.status(500).json({ success: false, message: "Error interno del servidor." });
  }
});

////////////////////////////////////////////////////////////////////////////////
// AUDITORÍA
////////////////////////////////////////////////////////////////////////////////
async function handlerAuditoria(_req, res) {
  try {
    const [rows] = await db.query(`
      SELECT
        id,
        DATE_FORMAT(fecha,'%Y-%m-%d %H:%i:%s') AS fecha,
        usuario,
        modulo,
        accion,
        descripcion
      FROM auditoria
      WHERE modulo NOT IN ('ventas', 'inventario')
      ORDER BY fecha DESC, id DESC
    `);
    res.json(rows);
  } catch (e) {
    console.error("Error en auditoria:", e);
    res.status(500).json({ message: "DB error" });
  }
}

app.get("/auditoria", requireLogin, requireRole("admin", "empleado"), handlerAuditoria);
app.get("/api/auditoria", requireLogin, requireRole("admin", "empleado"), handlerAuditoria);
////////////////////////////////////////////////////////////////////////////////
// LOTES
////////////////////////////////////////////////////////////////////////////////
app.get("/lotes", requireLogin, requireRole("admin", "empleado"), async (_req, res) => {
  try {
    const [rows] = await db.query(`
      SELECT 
        id,
        producto_id,
        numero_lote,
        DATE_FORMAT(fecha_vencimiento,'%Y-%m-%d') AS fecha_vencimiento,
        cantidad_inicial,
        cantidad_actual
      FROM lotes
      ORDER BY id DESC
    `);
    res.json(rows);
  } catch (e) {
    console.error("Error GET /lotes:", e);
    res.status(500).json({ message: "Error al obtener los lotes." });
  }
});

app.post("/lotes", requireAdminOrOverride, async (req, res) => {
  const { producto_id, numero_lote, fecha_vencimiento, cantidad_inicial, cantidad_actual } = req.body || {};

  if (!producto_id || !numero_lote || !fecha_vencimiento) {
    return res.status(400).json({
      message: "Faltan datos: producto_id, numero_lote, fecha_vencimiento.",
    });
  }

  const ci = Number(cantidad_inicial);
  const ca = Number(cantidad_actual);
  const numLote = String(numero_lote).trim();

  if (!Number.isInteger(ci) || ci <= 0) {
    return res.status(400).json({ message: "cantidad_inicial debe ser entero > 0" });
  }

  if (!Number.isInteger(ca) || ca < 0) {
    return res.status(400).json({ message: "cantidad_actual debe ser entero >= 0" });
  }

  const conn = await db.getConnection();

  try {
    await conn.beginTransaction();

    const [[p]] = await conn.query(
      "SELECT id FROM productos WHERE id = ? LIMIT 1 FOR UPDATE",
      [producto_id]
    );

    if (!p) {
      await conn.rollback();
      return res.status(400).json({ message: "producto_id no existe en productos." });
    }

    const [[existente]] = await conn.query(
      `SELECT id, cantidad_inicial, cantidad_actual
       FROM lotes
       WHERE producto_id = ? AND numero_lote = ? AND fecha_vencimiento = ?
       LIMIT 1
       FOR UPDATE`,
      [producto_id, numLote, fecha_vencimiento]
    );

    let loteId = null;
    let actualizado = false;

    if (existente) {
      await conn.query(
        `UPDATE lotes
         SET cantidad_inicial = cantidad_inicial + ?,
             cantidad_actual  = cantidad_actual + ?
         WHERE id = ?`,
        [ci, ca, existente.id]
      );
      loteId = existente.id;
      actualizado = true;
    } else {
      const [r] = await conn.query(
        `INSERT INTO lotes (producto_id, numero_lote, fecha_vencimiento, cantidad_inicial, cantidad_actual)
         VALUES (?,?,?,?,?)`,
        [producto_id, numLote, fecha_vencimiento, ci, ca]
      );
      loteId = r.insertId;
    }

    await conn.commit();
    res.status(actualizado ? 200 : 201).json({ success: true, id: loteId, actualizado });
  } catch (e) {
    await conn.rollback();
    console.error("Error POST /lotes:", e);
    res.status(500).json({ message: "Error al crear/actualizar el lote." });
  } finally {
    conn.release();
  }
});
////////////////////////////////////////////////////////////////////////////////
// PRODUCTOS
////////////////////////////////////////////////////////////////////////////////
const listProductos = async (_req, res) => {
  try {
    const [rows] = await db.query(`
      SELECT 
        id,
        nombre,
        codigo,
        precio,
        cantidad,
        lote,
        DATE_FORMAT(fecha_vencimiento, '%Y-%m-%d') AS fechaVencimiento
      FROM productos
      ORDER BY id DESC
    `);
    res.json(rows);
  } catch (e) {
    console.error("Error GET /productos:", e);
    res.status(500).json({ message: "DB error" });
  }
};

const createOrUpsertProducto = async (req, res) => {
  const { nombre, codigo, precio, cantidad } = req.body || {};
  const lote = (req.body?.lote ?? "").toString().trim();
  const fvRaw = req.body?.fecha_vencimiento ?? req.body?.fechaVencimiento ?? "";
  const fv = (fvRaw || "").trim();



  if (!nombre || !codigo || !lote || fv === "" || precio === undefined || cantidad === undefined) {
    return res.status(400).json({
      message: "Campos obligatorios: nombre, código, precio, cantidad, lote y fecha_vencimiento."
    });
  }

  const precioNum = Number(precio);
  const cantNum = Number(cantidad);

  if (!Number.isFinite(precioNum) || precioNum <= 0) {
    return res.status(400).json({ message: "El precio debe ser > 0." });
  }

  if (!Number.isInteger(cantNum) || cantNum < 0) {
    return res.status(400).json({ message: "La cantidad debe ser entero ≥ 0." });
  }

  const fechaRegex = /^\d{4}-\d{2}-\d{2}$/;
  if (!fechaRegex.test(fv) || Number.isNaN(new Date(fv).getTime())) {
    return res.status(400).json({ message: "fecha_vencimiento inválida (AAAA-MM-DD)." });
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    const [byCodigo] = await conn.query(
      "SELECT id FROM productos WHERE codigo = ?",
      [String(codigo).trim()]
    );
    if (byCodigo.length) {
      await conn.rollback();
      return res.status(409).json({ message: "Ya existe un producto con ese código." });
    }

    const [byNombre] = await conn.query(
      "SELECT id FROM productos WHERE nombre = ?",
      [String(nombre).trim()]
    );
    if (byNombre.length) {
      await conn.rollback();
      return res.status(409).json({ message: "Ya existe un producto con ese nombre." });
    }

    const [insertRes] = await conn.query(
      `INSERT INTO productos (nombre, codigo, precio, cantidad, lote, fecha_vencimiento)
       VALUES (?,?,?,?,?,?)`,
      [String(nombre).trim(), String(codigo).trim(), precioNum, cantNum, lote, fv]
    );

    const productoId = insertRes.insertId;

    const [[prod]] = await conn.query(
      `SELECT id, nombre, codigo, precio, cantidad, lote,
              DATE_FORMAT(fecha_vencimiento, '%Y-%m-%d') AS fechaVencimiento
       FROM productos
       WHERE id = ?`,
      [productoId]
    );

    await conn.query(
  `INSERT INTO lotes (producto_id, numero_lote, fecha_vencimiento, cantidad_inicial, cantidad_actual)
   VALUES (?,?,?,?,?)`,
  [productoId, lote, fv, cantNum, cantNum]
);
    await syncInventarioDespuesDeProducto(null, prod, conn);
    await conn.commit();

    await registrarAuditoria(
      req,
      "productos",
      "crear",
      `Creó producto "${prod.nombre}" (${prod.codigo}) lote=${prod.lote} cant=${prod.cantidad}`
    );

    return res.status(201).json(prod);
  } catch (e) {
    await conn.rollback();
    console.error("Error POST /productos:", e);
    return res.status(500).json({ message: e.message || "DB error" });
  } finally {
    conn.release();
  }
};

const updateProductoById = async (req, res) => {
  const { id } = req.params;
  const { nombre, codigo, precio, cantidad } = req.body || {};
  const lote = (req.body?.lote ?? "").toString().trim();
  const fvRaw = req.body?.fecha_vencimiento ?? req.body?.fechaVencimiento ?? "";
  const fv = (fvRaw || "").trim();

  const omitirAuditoria =
    req.body?.omitirAuditoria === true ||
    req.body?.origen === "venta";

  if (!nombre || !codigo || !lote || fv === "" || precio === undefined || cantidad === undefined) {
    return res.status(400).json({
      message: "Campos obligatorios: nombre, código, precio, cantidad, lote y fecha_vencimiento."
    });
  }

  const precioNum = Number(precio);
  const cantNum = Number(cantidad);

  if (!Number.isFinite(precioNum) || precioNum <= 0) {
    return res.status(400).json({ message: "El precio debe ser > 0." });
  }

  if (!Number.isInteger(cantNum) || cantNum < 0) {
    return res.status(400).json({ message: "La cantidad debe ser entero ≥ 0." });
  }

  const fechaRegex = /^\d{4}-\d{2}-\d{2}$/;
  if (!fechaRegex.test(fv) || Number.isNaN(new Date(fv).getTime())) {
    return res.status(400).json({ message: "fecha_vencimiento inválida (AAAA-MM-DD)." });
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    const [[prev]] = await conn.query(
      "SELECT id, nombre FROM productos WHERE id = ? FOR UPDATE",
      [id]
    );

    if (!prev) {
      await conn.rollback();
      return res.status(404).json({ message: "Producto no encontrado." });
    }

    const [dupCodigo] = await conn.query(
      "SELECT id FROM productos WHERE codigo = ? AND id <> ?",
      [String(codigo).trim(), id]
    );
    if (dupCodigo.length) {
      await conn.rollback();
      return res.status(409).json({ message: "Ya existe otro producto con ese código." });
    }

    const [dupNombre] = await conn.query(
      "SELECT id FROM productos WHERE nombre = ? AND id <> ?",
      [String(nombre).trim(), id]
    );
    if (dupNombre.length) {
      await conn.rollback();
      return res.status(409).json({ message: "Ya existe otro producto con ese nombre." });
    }

    await conn.query(
      `UPDATE productos
       SET nombre = ?, codigo = ?, precio = ?, cantidad = ?, lote = ?, fecha_vencimiento = ?
       WHERE id = ?`,
      [String(nombre).trim(), String(codigo).trim(), precioNum, cantNum, lote, fv, id]
    );

    const [[prod]] = await conn.query(
      `SELECT id, nombre, codigo, precio, cantidad, lote,
              DATE_FORMAT(fecha_vencimiento, '%Y-%m-%d') AS fechaVencimiento
       FROM productos
       WHERE id = ?`,
      [id]
    );

    await syncInventarioDespuesDeProducto(prev.nombre, prod, conn);
    await conn.commit();

    if (!omitirAuditoria) {
      await registrarAuditoria(
        req,
        "productos",
        "editar",
        `Editó producto "${prod.nombre}" (${prod.codigo}) lote=${prod.lote} cant=${prod.cantidad}`
      );
    }

    return res.json(prod);
  } catch (e) {
    await conn.rollback();
    console.error("Error PUT /productos/:id:", e);
    return res.status(500).json({ message: e.message || "DB error" });
  } finally {
    conn.release();
  }
};

const deleteProductoById = async (req, res) => {
  const { id } = req.params;
  const conn = await db.getConnection();

  try {
    await conn.beginTransaction();

    const [[prod]] = await conn.query(
      "SELECT id, nombre, codigo FROM productos WHERE id = ? FOR UPDATE",
      [id]
    );

    if (!prod) {
      await conn.rollback();
      return res.status(404).json({ message: "Producto no encontrado." });
    }

    await limpiarDependenciasProducto(conn, prod.id, prod.nombre);
    await conn.query("DELETE FROM productos WHERE id = ?", [prod.id]);

    await conn.commit();

    await registrarAuditoria(
      req,
      "productos",
      "eliminar",
      `Eliminó producto id=${prod.id} nombre="${prod.nombre}" código=${prod.codigo}`
    );

    return res.json({ success: true, message: "Producto eliminado correctamente." });
  } catch (e) {
    await conn.rollback();
    console.error("Error DELETE /productos/:id:", e);
    return res.status(500).json({ message: e.message || "DB error" });
  } finally {
    conn.release();
  }
};
async function limpiarDependenciasProducto(conn, productoId, nombreProducto) {
  const [lotes] = await conn.query(
    "SELECT id FROM lotes WHERE producto_id = ?",
    [productoId]
  );

  const loteIds = lotes.map(x => Number(x.id)).filter(Boolean);

  // 1. Borrar movimientos relacionados por producto
  await conn.query(
    "DELETE FROM movimientos_inventario WHERE producto_id = ?",
    [productoId]
  );

  // 2. Borrar movimientos relacionados por lote
  if (loteIds.length) {
    const marks = loteIds.map(() => "?").join(",");

    await conn.query(
      `DELETE FROM movimientos_inventario
       WHERE lote_id IN (${marks})`,
      loteIds
    );

    // si ventas también maneja lote_id, borra esas referencias
    await conn.query(
      `DELETE FROM ventas
       WHERE lote_id IN (${marks})`,
      loteIds
    );
  }

  // 3. Borrar otras dependencias del producto
  await conn.query("DELETE FROM detalle_licor WHERE producto_id = ?", [productoId]);
  await conn.query("DELETE FROM lotes WHERE producto_id = ?", [productoId]);

  // 4. Limpiar inventario/ventas por nombre si aplica en tu sistema
  if (nombreProducto) {
    await conn.query("DELETE FROM inventario WHERE producto = ?", [nombreProducto]);
    await conn.query("DELETE FROM ventas WHERE producto = ?", [nombreProducto]);
  }
}

const deleteProductoByCodigo = async (req, res) => {
  const { codigo } = req.params;
  const conn = await db.getConnection();

  try {
    await conn.beginTransaction();

    const [[prod]] = await conn.query(
      "SELECT id, nombre, codigo FROM productos WHERE codigo = ? FOR UPDATE",
      [codigo]
    );

    if (!prod) {
      await conn.rollback();
      return res.status(404).json({ message: "Producto no encontrado." });
    }

    await limpiarDependenciasProducto(conn, prod.id, prod.nombre);
    await conn.query("DELETE FROM productos WHERE id = ?", [prod.id]);

    await conn.commit();

    await registrarAuditoria(
      req,
      "productos",
      "eliminar",
      `Eliminó producto id=${prod.id} nombre="${prod.nombre}" código=${prod.codigo}`
    );

    return res.json({ success: true, message: "Producto eliminado correctamente." });
  } catch (e) {
    await conn.rollback();
    console.error("Error DELETE /productos/code/:codigo:", e);
    return res.status(500).json({ message: e.message || "DB error" });
  } finally {
    conn.release();
  }
};

// Endpoints productos + alias
app.get("/productos", requireLogin, requireRole("admin", "empleado"), listProductos);
app.post("/productos", requireAdminOrOverride, createOrUpsertProducto);
app.put("/productos/:id", requireAdminOrOverride, updateProductoById);
app.delete("/productos/:id", requireAdminOrOverride, deleteProductoById);
app.delete("/productos/code/:codigo", requireAdminOrOverride, deleteProductoByCodigo);

app.get("/api/productos", requireLogin, requireRole("admin", "empleado"), listProductos);
app.post("/api/productos", requireAdminOrOverride, createOrUpsertProducto);
app.put("/api/productos/:id", requireAdminOrOverride, updateProductoById);
app.delete("/api/productos/:id", requireAdminOrOverride, deleteProductoById);

////////////////////////////////////////////////////////////////////////////////
// PRODUCTOS + DETALLE LICOR
////////////////////////////////////////////////////////////////////////////////
const listProductosLicor = async (_req, res) => {
  try {
    const [rows] = await db.query(`
      SELECT 
        p.id,
        p.nombre,
        p.codigo,
        p.precio,
        p.cantidad,
        p.lote,
        DATE_FORMAT(p.fecha_vencimiento, '%Y-%m-%d') AS fecha_vencimiento,
        dl.capacidad_ml,
        dl.ml_por_trago,
        dl.precio_trago,
        dl.tipo_presentacion,
        CASE 
          WHEN dl.capacidad_ml IS NOT NULL 
               AND dl.ml_por_trago IS NOT NULL 
               AND dl.ml_por_trago > 0
          THEN FLOOR((p.cantidad * dl.capacidad_ml) / dl.ml_por_trago)
          ELSE NULL
        END AS tragos_disponibles
      FROM productos p
      LEFT JOIN detalle_licor dl ON dl.producto_id = p.id
      ORDER BY p.id DESC
    `);
    res.json(rows);
  } catch (e) {
    console.error("Error en listProductosLicor:", e);
    res.status(500).json({ message: "DB error" });
  }
};

app.get("/api/productos-licor", requireLogin, requireRole("admin", "empleado"), listProductosLicor);

////////////////////////////////////////////////////////////////////////////////
// FEFO: consumir lotes
////////////////////////////////////////////////////////////////////////////////
async function consumirLotesFEFO(conn, productoId, cantidadNecesaria) {
  let restante = Number(cantidadNecesaria) || 0;
  if (restante <= 0) return [];

  const [lotesDisp] = await conn.query(
    `
    SELECT id, numero_lote, fecha_vencimiento, cantidad_actual
    FROM lotes
    WHERE producto_id = ? AND cantidad_actual > 0
    ORDER BY fecha_vencimiento ASC, id ASC
    FOR UPDATE
    `,
    [productoId]
  );

  const consumos = [];

  for (const l of lotesDisp) {
    if (restante <= 0) break;

    const stock = Number(l.cantidad_actual || 0);
    if (stock <= 0) continue;

    const usar = Math.min(stock, restante);

    await conn.query(
      `UPDATE lotes SET cantidad_actual = cantidad_actual - ? WHERE id = ?`,
      [usar, l.id]
    );

    consumos.push({
      lote_id: l.id,
      numero_lote: l.numero_lote,
      fecha_vencimiento: l.fecha_vencimiento,
      cantidad: usar,
    });

    restante -= usar;
  }

  if (restante > 0) {
    throw new Error(`Stock insuficiente en lotes. Faltan ${restante} unidades para completar la venta.`);
  }

  return consumos;
}

////////////////////////////////////////////////////////////////////////////////
// VENTAS
////////////////////////////////////////////////////////////////////////////////
app.post("/sales", requireLogin, requireRole("admin", "empleado"), async (req, res) => {
  const { producto, cantidad, fecha } = req.body || {};

  if (!producto || !fecha) {
    return res.status(400).json({ message: "producto y fecha son obligatorios" });
  }

  const qty = Number(cantidad) || 0;
  if (!Number.isInteger(qty) || qty <= 0) {
    return res.status(400).json({ message: "cantidad debe ser entero > 0" });
  }

  const user = req.session.user || {};
  const usuarioId = user?.id ?? null;
  const usuarioNombre = (user?.cedula || user?.nombre)
    ? `${user.cedula || ""} ${user.nombre || ""}`.trim()
    : null;

  const conn = await db.getConnection();

  try {
    await conn.beginTransaction();

    const [[p]] = await conn.query(
      `SELECT id, nombre, codigo, precio, cantidad, lote, fecha_vencimiento
       FROM productos
       WHERE nombre = ?
       FOR UPDATE`,
      [producto]
    );

    if (!p) {
      await conn.rollback();
      return res.status(404).json({ message: "Producto no encontrado." });
    }

    const stockGlobal = Number(p.cantidad || 0);
    if (qty > stockGlobal) {
      await conn.rollback();
      return res.status(400).json({ message: `Stock insuficiente. Disponible: ${stockGlobal}` });
    }

    let consumos = [];
    try {
      consumos = await consumirLotesFEFO(conn, p.id, qty);
    } catch (e) {
      const [hayLotes] = await conn.query(
        `SELECT 1 FROM lotes WHERE producto_id=? LIMIT 1`,
        [p.id]
      );

      if (hayLotes.length) throw e;

      consumos = [{
        lote_id: null,
        numero_lote: p.lote || null,
        fecha_vencimiento: p.fecha_vencimiento || null,
        cantidad: qty,
      }];
    }

    const nuevoStock = stockGlobal - qty;
    await conn.query(`UPDATE productos SET cantidad=? WHERE id=?`, [nuevoStock, p.id]);

    const unit = Number(p.precio || 0);

    for (const c of consumos) {
      const totalLinea = unit * Number(c.cantidad || 0);

      await conn.query(
        `INSERT INTO ventas
         (producto, cantidad, total, fecha, usuario_id, usuario_nombre, lote, lote_id, fecha_vencimiento_lote)
         VALUES (?,?,?,?,?,?,?,?,?)`,
        [
          p.nombre,
          c.cantidad,
          totalLinea,
          fecha,
          usuarioId,
          usuarioNombre,
          c.numero_lote || null,
          c.lote_id || null,
          c.fecha_vencimiento || null,
        ]
      );

      await conn.query(
        `INSERT INTO movimientos_inventario
         (producto_id, tipo, cantidad, motivo, usuario_id, usuario_nombre, lote, fecha_vencimiento_lote, lote_id)
         VALUES (?,?,?,?,?,?,?,?,?)`,
        [
          p.id,
          "salida",
          c.cantidad,
          "Venta",
          usuarioId,
          usuarioNombre,
          c.numero_lote || null,
          c.fecha_vencimiento || null,
          c.lote_id || null,
        ]
      );
    }

    await upsertInventario(p.nombre, nuevoStock, p.precio, conn);

    await conn.commit();
    
    return res.status(201).json({
      success: true,
      message: "Venta realizada.",
      producto: p.nombre,
      cantidad: qty,
      consumos,
    });
  } catch (e) {
    await conn.rollback();
    console.error("Error en POST /sales FEFO:", e);
    return res.status(500).json({ message: e.message || "DB error" });
  } finally {
    conn.release();
  }
});

app.get("/sales", requireLogin, requireRole("admin", "empleado"), async (_req, res) => {
  try {
    const [rows] = await db.query(`
      SELECT 
        id,
        producto,
        cantidad,
        total,
        DATE_FORMAT(fecha,'%Y-%m-%d') AS fecha,
        COALESCE(usuario_nombre,'') AS usuario,
        lote,
        lote_id,
        DATE_FORMAT(fecha_vencimiento_lote,'%Y-%m-%d') AS fecha_vencimiento_lote
      FROM ventas
      ORDER BY id DESC
    `);
    res.json(rows);
  } catch (e) {
    console.error("Error GET /sales:", e);
    res.status(500).json({ message: "DB error" });
  }
});

app.get("/api/sales", requireLogin, requireRole("admin", "empleado"), async (_req, res) => {
  try {
    const [rows] = await db.query(`
      SELECT 
        id,
        producto,
        cantidad,
        total,
        DATE_FORMAT(fecha,'%Y-%m-%d') AS fecha,
        COALESCE(usuario_nombre,'') AS usuario,
        lote,
        lote_id,
        DATE_FORMAT(fecha_vencimiento_lote,'%Y-%m-%d') AS fecha_vencimiento_lote
      FROM ventas
      ORDER BY id DESC
    `);
    res.json(rows);
  } catch (e) {
    console.error("Error GET /api/sales:", e);
    res.status(500).json({ message: "DB error" });
  }
});

////////////////////////////////////////////////////////////////////////////////
// MOVIMIENTOS INVENTARIO
////////////////////////////////////////////////////////////////////////////////
app.post("/inventario/movimientos", requireAdminOrOverride, async (req, res) => {
  const { producto_id, tipo, cantidad, motivo, lote, fecha_vencimiento_lote, lote_id } = req.body || {};

  if (!producto_id || !tipo || !cantidad) {
    return res.status(400).json({ message: "Faltan datos del movimiento." });
  }

  const qty = Number(cantidad) || 0;
  if (!Number.isInteger(qty) || qty <= 0) {
    return res.status(400).json({ message: "cantidad debe ser entero > 0" });
  }

  const user = req.session.user || {};
  const usuarioId = user?.id ?? null;
  const usuarioNombre = (user?.cedula || user?.nombre)
    ? `${user.cedula || ""} ${user.nombre || ""}`.trim()
    : null;

  const conn = await db.getConnection();

  try {
    await conn.beginTransaction();

    const [[p]] = await conn.query(
      `SELECT id, nombre, precio, cantidad
       FROM productos
       WHERE id = ?
       LIMIT 1
       FOR UPDATE`,
      [producto_id]
    );

    if (!p) {
      await conn.rollback();
      return res.status(404).json({ message: "Producto no encontrado." });
    }

    if (!["entrada", "salida"].includes(tipo)) {
      await conn.rollback();
      return res.status(400).json({ message: "Tipo de movimiento inválido." });
    }

    // ENTRADA:
    // aquí NO tocamos lotes porque tu frontend ya llama aparte a POST /lotes
    if (tipo === "entrada") {
      await conn.query(
        `INSERT INTO movimientos_inventario
         (producto_id, tipo, cantidad, motivo, usuario_id, usuario_nombre, lote, fecha_vencimiento_lote, lote_id)
         VALUES (?,?,?,?,?,?,?,?,?)`,
        [
          producto_id,
          tipo,
          qty,
          motivo || null,
          usuarioId,
          usuarioNombre,
          lote || null,
          fecha_vencimiento_lote || null,
          lote_id || null,
        ]
      );

      await conn.commit();

      return res.json({ success: true });
    }

    // SALIDA
    const [hayLotesRows] = await conn.query(
      `SELECT 1
       FROM lotes
       WHERE producto_id = ?
       LIMIT 1`,
      [producto_id]
    );

    const hayLotes = hayLotesRows.length > 0;

    // Si el producto no usa lotes en tabla lotes, solo registra el movimiento
    if (!hayLotes) {
      await conn.query(
        `INSERT INTO movimientos_inventario
         (producto_id, tipo, cantidad, motivo, usuario_id, usuario_nombre, lote, fecha_vencimiento_lote, lote_id)
         VALUES (?,?,?,?,?,?,?,?,?)`,
        [
          producto_id,
          tipo,
          qty,
          motivo || null,
          usuarioId,
          usuarioNombre,
          lote || null,
          fecha_vencimiento_lote || null,
          lote_id || null,
        ]
      );

      await conn.commit();

      return res.json({ success: true });
    }

    let consumos = [];

    if (lote_id) {
      const [[loteSel]] = await conn.query(
        `SELECT id, numero_lote, fecha_vencimiento, cantidad_actual
         FROM lotes
         WHERE id = ? AND producto_id = ?
         LIMIT 1
         FOR UPDATE`,
        [lote_id, producto_id]
      );

      if (!loteSel) {
        await conn.rollback();
        return res.status(404).json({ message: "Lote no encontrado para este producto." });
      }

      const stockLote = Number(loteSel.cantidad_actual || 0);
      if (qty > stockLote) {
        await conn.rollback();
        return res.status(400).json({
          message: `Stock insuficiente en el lote. Disponible: ${stockLote}`
        });
      }

      await conn.query(
        `UPDATE lotes
         SET cantidad_actual = cantidad_actual - ?
         WHERE id = ?`,
        [qty, loteSel.id]
      );

      consumos = [{
        lote_id: loteSel.id,
        numero_lote: loteSel.numero_lote,
        fecha_vencimiento: loteSel.fecha_vencimiento,
        cantidad: qty,
      }];
    } else {
      consumos = await consumirLotesFEFO(conn, producto_id, qty);
    }

    for (const c of consumos) {
      await conn.query(
        `INSERT INTO movimientos_inventario
         (producto_id, tipo, cantidad, motivo, usuario_id, usuario_nombre, lote, fecha_vencimiento_lote, lote_id)
         VALUES (?,?,?,?,?,?,?,?,?)`,
        [
          producto_id,
          "salida",
          Number(c.cantidad || 0),
          motivo || null,
          usuarioId,
          usuarioNombre,
          c.numero_lote || null,
          c.fecha_vencimiento || null,
          c.lote_id || null,
        ]
      );
    }

    await syncProductoConLotes(conn, producto_id);

    await conn.commit();

    return res.json({ success: true, consumos });
  } catch (e) {
    await conn.rollback();
    console.error("Error mov inventario:", e);
    res.status(500).json({ message: e.message || "DB error" });
  } finally {
    conn.release();
  }
});

const queryMovs = `
  SELECT
    m.id,
    m.producto_id,
    p.nombre AS producto_nombre,
    m.tipo,
    m.cantidad,
    COALESCE(m.motivo, '') AS motivo,
    COALESCE(m.usuario_nombre, '') AS usuario,
    m.lote,
    m.lote_id,
    DATE_FORMAT(m.fecha_vencimiento_lote, '%Y-%m-%d') AS fecha_vencimiento_lote,
    DATE_FORMAT(m.fecha, '%Y-%m-%d %H:%i:%s') AS fecha
  FROM movimientos_inventario m
  LEFT JOIN productos p ON p.id = m.producto_id
  ORDER BY m.id DESC
`;

app.get("/inventario/movimientos", requireLogin, requireRole("admin", "empleado"), async (_req, res) => {
  try {
    const [rows] = await db.query(queryMovs);
    res.json(rows);
  } catch (e) {
    console.error("Error list mov inventario:", e);
    res.status(500).json({ message: "DB error" });
  }
});

app.get("/api/inventario/movimientos", requireLogin, requireRole("admin", "empleado"), async (_req, res) => {
  try {
    const [rows] = await db.query(queryMovs);
    res.json(rows);
  } catch (e) {
    console.error("Error list mov inventario (api):", e);
    res.status(500).json({ message: "DB error" });
  }
});

////////////////////////////////////////////////////////////////////////////////
// INVENTARIO LIST
////////////////////////////////////////////////////////////////////////////////
app.get("/inventory", requireLogin, requireRole("admin", "empleado"), async (_req, res) => {
  try {
    const [rows] = await db.query(`
      SELECT id, producto, cantidad, valor
      FROM inventario
      ORDER BY id DESC
    `);
    res.json(rows);
  } catch (e) {
    console.error("Error GET /inventory:", e);
    res.status(500).json({ message: "DB error" });
  }
});

app.get("/api/inventario", requireLogin, requireRole("admin", "empleado"), async (_req, res) => {
  try {
    const [rows] = await db.query(`
      SELECT id, producto, cantidad, valor
      FROM inventario
      ORDER BY id DESC
    `);
    res.json(rows);
  } catch (e) {
    console.error("Error GET /api/inventario:", e);
    res.status(500).json({ message: "DB error" });
  }
});

////////////////////////////////////////////////////////////////////////////////
// USUARIOS / PROVEEDORES
////////////////////////////////////////////////////////////////////////////////
app.get("/users", requireLogin, requireRole("admin", "empleado"), async (_req, res) => {
  try {
    const [rows] = await db.query(`
      SELECT id, cedula, nombre, apellido, correo, rol
      FROM usuarios
      ORDER BY id DESC
    `);
    res.json(rows);
  } catch (e) {
    console.error("Error GET /users:", e);
    res.status(500).json({ message: "DB error" });
  }
});

app.get("/suppliers", requireLogin, requireRole("admin", "empleado"), async (_req, res) => {
  try {
    const [rows] = await db.query(`
      SELECT id, nombre, contacto, producto
      FROM proveedores
      ORDER BY id DESC
    `);
    res.json(rows);
  } catch (e) {
    console.error("Error GET /suppliers:", e);
    res.status(500).json({ message: "DB error" });
  }
});

app.get("/proveedores", requireLogin, requireRole("admin", "empleado"), async (_req, res) => {
  try {
    const [rows] = await db.query(`
      SELECT id, nombre, contacto, producto
      FROM proveedores
      ORDER BY id DESC
    `);
    res.json(rows);
  } catch (e) {
    console.error("Error GET /proveedores:", e);
    res.status(500).json({ message: "DB error" });
  }
});

app.get("/api/users", requireLogin, requireRole("admin", "empleado"), async (_req, res) => {
  try {
    const [rows] = await db.query(`
      SELECT id, cedula, nombre, apellido, correo, rol
      FROM usuarios
      ORDER BY id DESC
    `);
    res.json(rows);
  } catch (e) {
    console.error("Error GET /api/users:", e);
    res.status(500).json({ message: "DB error" });
  }
});

app.get("/api/suppliers", requireLogin, requireRole("admin", "empleado"), async (_req, res) => {
  try {
    const [rows] = await db.query(`
      SELECT id, nombre, contacto, producto
      FROM proveedores
      ORDER BY id DESC
    `);
    res.json(rows);
  } catch (e) {
    console.error("Error GET /api/suppliers:", e);
    res.status(500).json({ message: "DB error" });
  }
});

////////////////////////////////////////////////////////////////////////////////
// USUARIOS CRUD
////////////////////////////////////////////////////////////////////////////////

// Crear usuario
app.post("/users", requireAdminOrOverride, async (req, res) => {
  const { cedula, nombre, apellido, correo, rol } = req.body || {};

  const ced = String(cedula || "").trim();
  const nom = String(nombre || "").trim();
  const ape = String(apellido || "").trim();
  const cor = String(correo || "").trim();
  const r   = String(rol || "empleado").trim().toLowerCase();

  if (!ced || !nom || !ape || !cor || !r) {
    return res.status(400).json({
      message: "Campos obligatorios: cedula, nombre, apellido, correo y rol."
    });
  }

  if (!["admin", "empleado"].includes(r)) {
    return res.status(400).json({ message: "Rol inválido." });
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    const [dupCedUser] = await conn.query(
      "SELECT id FROM usuarios WHERE cedula = ? LIMIT 1",
      [ced]
    );
    if (dupCedUser.length) {
      await conn.rollback();
      return res.status(409).json({ message: "Ya existe un usuario con esa cédula." });
    }

    const [dupCorreo] = await conn.query(
      "SELECT id FROM usuarios WHERE correo = ? LIMIT 1",
      [cor]
    );
    if (dupCorreo.length) {
      await conn.rollback();
      return res.status(409).json({ message: "Ya existe un usuario con ese correo." });
    }

    const [dupRol] = await conn.query(
      "SELECT id FROM roles WHERE cedula = ? LIMIT 1",
      [ced]
    );
    if (dupRol.length) {
      await conn.rollback();
      return res.status(409).json({ message: "Ya existe un registro de acceso con esa cédula." });
    }

    // clave temporal: misma cédula
    const [roleResult] = await conn.query(
      `INSERT INTO roles (cedula, clave, rol) VALUES (?,?,?)`,
      [ced, ced, r]
    );

    await conn.query(
      `INSERT INTO usuarios (cedula, nombre, apellido, correo, id_roles, rol)
       VALUES (?,?,?,?,?,?)`,
      [ced, nom, ape, cor, roleResult.insertId, r]
    );

    const [[nuevo]] = await conn.query(
      `SELECT id, cedula, nombre, apellido, correo, rol
       FROM usuarios
       WHERE cedula = ?`,
      [ced]
    );

    await conn.commit();

    await registrarAuditoria(
      req,
      "usuarios",
      "crear",
      `Creó usuario "${nom} ${ape}" cédula=${ced} rol=${r}`
    );

    return res.status(201).json({
      success: true,
      message: "Usuario creado correctamente. La clave temporal es la cédula.",
      item: nuevo
    });
  } catch (e) {
    await conn.rollback();
    console.error("Error POST /users:", e);
    return res.status(500).json({ message: "Error interno del servidor." });
  } finally {
    conn.release();
  }
});

// Editar usuario
app.put("/users/:id", requireAdminOrOverride, async (req, res) => {
  const { id } = req.params;
  const { cedula, nombre, apellido, correo, rol } = req.body || {};

  const ced = String(cedula || "").trim();
  const nom = String(nombre || "").trim();
  const ape = String(apellido || "").trim();
  const cor = String(correo || "").trim();
  const r   = String(rol || "empleado").trim().toLowerCase();

  if (!ced || !nom || !ape || !cor || !r) {
    return res.status(400).json({
      message: "Campos obligatorios: cedula, nombre, apellido, correo y rol."
    });
  }

  if (!["admin", "empleado"].includes(r)) {
    return res.status(400).json({ message: "Rol inválido." });
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    const [[actual]] = await conn.query(
      `SELECT id, cedula, nombre, apellido, correo, rol, id_roles
       FROM usuarios
       WHERE id = ? FOR UPDATE`,
      [id]
    );

    if (!actual) {
      await conn.rollback();
      return res.status(404).json({ message: "Usuario no encontrado." });
    }

    const [dupCed] = await conn.query(
      "SELECT id FROM usuarios WHERE cedula = ? AND id <> ? LIMIT 1",
      [ced, id]
    );
    if (dupCed.length) {
      await conn.rollback();
      return res.status(409).json({ message: "Ya existe otro usuario con esa cédula." });
    }

    const [dupCorreo] = await conn.query(
      "SELECT id FROM usuarios WHERE correo = ? AND id <> ? LIMIT 1",
      [cor, id]
    );
    if (dupCorreo.length) {
      await conn.rollback();
      return res.status(409).json({ message: "Ya existe otro usuario con ese correo." });
    }

    if (actual.cedula !== ced) {
      const [dupRolCed] = await conn.query(
        "SELECT id FROM roles WHERE cedula = ? LIMIT 1",
        [ced]
      );
      if (dupRolCed.length) {
        await conn.rollback();
        return res.status(409).json({ message: "Ya existe acceso con esa cédula en roles." });
      }
    }

    await conn.query(
      `UPDATE usuarios
       SET cedula = ?, nombre = ?, apellido = ?, correo = ?, rol = ?
       WHERE id = ?`,
      [ced, nom, ape, cor, r, id]
    );

    await conn.query(
      `UPDATE roles
       SET cedula = ?, rol = ?
       WHERE cedula = ?`,
      [ced, r, actual.cedula]
    );

    const [[editado]] = await conn.query(
      `SELECT id, cedula, nombre, apellido, correo, rol
       FROM usuarios
       WHERE id = ?`,
      [id]
    );

    await conn.commit();

    await registrarAuditoria(
      req,
      "usuarios",
      "editar",
      `Editó usuario id=${id} cédula=${ced} rol=${r}`
    );

    return res.json({
      success: true,
      message: "Usuario actualizado correctamente.",
      item: editado
    });
  } catch (e) {
    await conn.rollback();
    console.error("Error PUT /users/:id:", e);
    return res.status(500).json({ message: "Error interno del servidor." });
  } finally {
    conn.release();
  }
});

// Eliminar usuario
app.delete("/users/:id", requireAdminOrOverride, async (req, res) => {
  const { id } = req.params;

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    const [[actual]] = await conn.query(
      `SELECT id, cedula, nombre, apellido, rol
       FROM usuarios
       WHERE id = ? FOR UPDATE`,
      [id]
    );

    if (!actual) {
      await conn.rollback();
      return res.status(404).json({ message: "Usuario no encontrado." });
    }

    if (actual.cedula === "admin") {
      await conn.rollback();
      return res.status(400).json({ message: "No se puede eliminar el usuario administrador principal." });
    }

    await conn.query(`DELETE FROM usuarios WHERE id = ?`, [id]);
    await conn.query(`DELETE FROM roles WHERE cedula = ?`, [actual.cedula]);

    await conn.commit();

    await registrarAuditoria(
      req,
      "usuarios",
      "eliminar",
      `Eliminó usuario id=${id} cédula=${actual.cedula} nombre="${actual.nombre} ${actual.apellido || ""}".trim()`
    );

    return res.json({
      success: true,
      message: "Usuario eliminado correctamente."
    });
  } catch (e) {
    await conn.rollback();
    console.error("Error DELETE /users/:id:", e);
    return res.status(500).json({ message: "Error interno del servidor." });
  } finally {
    conn.release();
  }
});

app.post("/api/users", requireAdminOrOverride, async (req, res) => {
  req.params = {};
  return app._router.handle(req, res, () => {});
});

app.put("/api/users/:id", requireAdminOrOverride, async (req, res) => {
  return app._router.handle(req, res, () => {});
});

app.delete("/api/users/:id", requireAdminOrOverride, async (req, res) => {
  return app._router.handle(req, res, () => {});
});

app.post("/admin/authorize", requireLogin, async (req, res) => {
  const { cedula, password } = req.body || {};

  if (!cedula || !password) {
    return res.status(400).json({
      success: false,
      message: "Debes ingresar cédula y contraseña."
    });
  }

  try {
    const [rows] = await db.query(
      `
      SELECT r.cedula, r.rol, u.nombre, u.apellido
      FROM roles r
      INNER JOIN usuarios u ON u.cedula = r.cedula
      WHERE r.cedula = ? AND r.clave = ? AND r.rol = 'admin'
      LIMIT 1
      `,
      [cedula, password]
    );

    if (!rows.length) {
      return res.status(401).json({
        success: false,
        message: "Credenciales de administrador inválidas."
      });
    }

    // autorización temporal por 10 minutos
    req.session.adminOverrideUntil = Date.now() + (10 * 60 * 1000);

    return res.json({
      success: true,
      message: "Autorización concedida."
    });
  } catch (error) {
    console.error("Error en /admin/authorize:", error);
    return res.status(500).json({
      success: false,
      message: "Error interno del servidor."
    });
  }
});

////////////////////////////////////////////////////////////////////////////////
// START
////////////////////////////////////////////////////////////////////////////////
initDB()
  .then(seedAdmin)
  .then(() => {
    app.listen(PORT, () => {
      console.log(`🚀 Servidor corriendo en http://localhost:${PORT}`);
    });
  })
  .catch((e) => {
    console.error("Error iniciando la app:", e);
    process.exit(1);
  });