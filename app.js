require('dotenv').config();
const express = require('express');
const { initDb } = require('./db');

const app = express();

app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));

// CORS: necessário para chamadas do app mobile e para desenvolvimento local
// (site e servidor em portas/origens diferentes). Em produção no Netlify,
// o site e a função ficam na mesma origem por causa do redirect em netlify.toml,
// então isso não chega a ser usado pelo navegador, mas não atrapalha.
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', req.headers.origin || '*');
  res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.header('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

// Garante que as tabelas existem antes de qualquer rota da API.
// initDb() é idempotente e, depois da primeira execução em cada
// instância "quente" da função, não faz nada nas chamadas seguintes.
app.use(async (req, res, next) => {
  try {
    await initDb();
    next();
  } catch (err) {
    console.error('Erro ao inicializar o banco de dados:', err);
    res.status(500).json({ erro: 'Não foi possível conectar ao banco de dados. Verifique a variável DATABASE_URL.' });
  }
});

app.use('/api/professora', require('./routes/professora'));
app.use('/api/aluno', require('./routes/aluno'));

app.get('/health', (req, res) => res.json({ ok: true }));

app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return next(err);
  res.status(500).json({ erro: err.message || 'Erro interno do servidor.' });
});

module.exports = app;
