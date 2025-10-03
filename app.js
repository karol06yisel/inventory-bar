const express = require('express');
const app = express();
const port = 3000;

const mysql = require('mysql2/promise');
const cors = require('cors');
const session = require('express-session');

// Middleware para leer JSON
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
// Configuración de CORS


app.use(cors({
    origin: true,  // acepta cualquier origen dinámicamente
    credentials: true
}));


app.use(session({
    secret: 'asdafghjajnalkam6179811',
    resave: false,
    saveUninitialized: true
}));

// Conexión a MySQL
const connection = mysql.createPool({
    host: 'localhost',
    user: 'root',
    database: 'inventory bar',
});

app.get('/', (req, res) => {
    res.send('Hello World!');
});

// Ruta de login con POST
// Ruta de login con POST
app.post('/login', async (req, res) => {
    console.log("BODY RECIBIDO:", req.body);
    const { cedula, password } = req.body || {};

    try {
        const [results] = await connection.query(
            "SELECT * FROM `roles` WHERE `cedula` = ? AND `clave` = ?",
            [cedula, password]
        );

        if (results.length > 0) {
            const user = results[0];
            req.session.cedula = user.cedula;

            res.status(200).json({
                success: true,
                mensaje: 'Inicio de sesión correcto',
                cedula: user.cedula,
                id: user.ID
            });
        } else {
            res.status(401).json({ success: false, mensaje: 'Usuario o clave incorrectos' });
        }
    } catch (err) {
        console.log("Error en DB:", err);
        res.status(500).json({ success: false, mensaje: 'Error en la base de datos' });
    }
});

app.listen(port, () => {
    console.log(`Servidor corriendo en http://localhost:${port}`);
});
