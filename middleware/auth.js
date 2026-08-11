const { query } = require('../db');

function extrairToken(req) {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) return header.slice(7).trim();
  // Fallback: navigator.sendBeacon() (usado para avisar o servidor quando o
  // aluno fecha/recarrega a página durante a prova) não permite definir
  // cabeçalhos customizados, então nesse caso o token vem no corpo da requisição.
  if (req.body && typeof req.body.token === 'string') return req.body.token;
  return null;
}

// Autenticação por token (Authorization: Bearer <token>).
// Usada tanto pelo site (token salvo em localStorage) quanto pelo app mobile
// (token salvo em AsyncStorage) — não depende de cookies/sessão, o que é
// necessário em ambiente serverless (Netlify Functions) onde não há memória
// compartilhada e confiável entre requisições.
async function exigirProfessora(req, res, next) {
  const token = extrairToken(req);
  if (!token) return res.status(401).json({ erro: 'É necessário estar logada como professora.' });

  try {
    const { rows } = await query("SELECT * FROM tokens WHERE token = $1 AND tipo = 'professora'", [token]);
    if (!rows[0]) return res.status(401).json({ erro: 'Sessão expirada, faça login novamente.' });
    req.professoraId = rows[0].professora_id;
    next();
  } catch (err) {
    next(err);
  }
}

async function exigirAluno(req, res, next) {
  const token = extrairToken(req);
  if (!token) return res.status(401).json({ erro: 'É necessário entrar na sala primeiro.' });

  try {
    const { rows } = await query("SELECT * FROM tokens WHERE token = $1 AND tipo = 'aluno'", [token]);
    if (!rows[0]) return res.status(401).json({ erro: 'Sessão expirada, entre na sala novamente.' });
    req.aluno = { salaId: rows[0].aluno_sala_id, nome: rows[0].aluno_nome };
    next();
  } catch (err) {
    next(err);
  }
}

module.exports = { exigirProfessora, exigirAluno };
