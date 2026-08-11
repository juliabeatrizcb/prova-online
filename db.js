const { Pool } = require('pg');

if (!process.env.DATABASE_URL) {
  console.warn('[db] Aviso: variável de ambiente DATABASE_URL não definida. Configure a connection string do Supabase (Settings → Database → Connection string → "Transaction pooler").');
}

// Pool pequeno: em ambiente serverless (Netlify Functions) cada invocação já é isolada,
// então não faz sentido manter muitas conexões abertas por instância.
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL && process.env.DATABASE_URL.includes('localhost')
    ? false
    : { rejectUnauthorized: false },
  max: process.env.NETLIFY ? 1 : 5,
  idleTimeoutMillis: 10000
});

async function query(texto, parametros) {
  return pool.query(texto, parametros);
}

// Executa uma função dentro de uma transação real (BEGIN/COMMIT/ROLLBACK),
// necessário porque pool.query() sozinho pode usar conexões diferentes a cada chamada.
async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const resultado = await fn(client);
    await client.query('COMMIT');
    return resultado;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

const SQL_SCHEMA = `
CREATE TABLE IF NOT EXISTS professoras (
  id SERIAL PRIMARY KEY,
  nome TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  senha_hash TEXT NOT NULL,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS salas (
  id SERIAL PRIMARY KEY,
  professora_id INTEGER NOT NULL REFERENCES professoras(id) ON DELETE CASCADE,
  nome TEXT NOT NULL,
  codigo TEXT NOT NULL UNIQUE,
  senha_hash TEXT NOT NULL,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS provas (
  id SERIAL PRIMARY KEY,
  sala_id INTEGER NOT NULL REFERENCES salas(id) ON DELETE CASCADE,
  titulo TEXT NOT NULL,
  arquivo_original TEXT,
  duracao_minutos INTEGER,
  ativa BOOLEAN NOT NULL DEFAULT true,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS questoes (
  id SERIAL PRIMARY KEY,
  prova_id INTEGER NOT NULL REFERENCES provas(id) ON DELETE CASCADE,
  ordem INTEGER NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('multipla','dissertativa')),
  enunciado TEXT NOT NULL,
  opcoes TEXT,
  resposta_correta TEXT,
  pontos REAL NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS tentativas (
  id SERIAL PRIMARY KEY,
  prova_id INTEGER NOT NULL REFERENCES provas(id) ON DELETE CASCADE,
  aluno_nome TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'em_andamento' CHECK (status IN ('em_andamento','concluida','encerrada_violacao')),
  nota_automatica REAL NOT NULL DEFAULT 0,
  nota_manual REAL NOT NULL DEFAULT 0,
  nota_final REAL,
  iniciada_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  finalizada_em TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS respostas (
  id SERIAL PRIMARY KEY,
  tentativa_id INTEGER NOT NULL REFERENCES tentativas(id) ON DELETE CASCADE,
  questao_id INTEGER NOT NULL REFERENCES questoes(id) ON DELETE CASCADE,
  resposta_texto TEXT,
  correta BOOLEAN,
  pontos_obtidos REAL NOT NULL DEFAULT 0,
  corrigida_manualmente BOOLEAN NOT NULL DEFAULT false,
  UNIQUE (tentativa_id, questao_id)
);

CREATE TABLE IF NOT EXISTS tokens (
  token TEXT PRIMARY KEY,
  tipo TEXT NOT NULL CHECK (tipo IN ('professora','aluno')),
  professora_id INTEGER REFERENCES professoras(id) ON DELETE CASCADE,
  aluno_sala_id INTEGER REFERENCES salas(id) ON DELETE CASCADE,
  aluno_nome TEXT,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
`;

let inicializado = false;

// Idempotente: seguro rodar em toda "cold start" de função serverless.
async function initDb() {
  if (inicializado) return;
  await pool.query(SQL_SCHEMA);
  inicializado = true;
}

module.exports = { pool, query, withTransaction, initDb };
