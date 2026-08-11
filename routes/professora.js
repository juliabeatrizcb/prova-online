const express = require('express');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const path = require('path');
const os = require('os');
const fs = require('fs');
const crypto = require('crypto');
const { query, withTransaction } = require('../db');
const { exigirProfessora } = require('../middleware/auth');
const { extrairQuestoes } = require('../utils/parser');
const { recalcularNotaTentativa } = require('../utils/notas');

const router = express.Router();

// Em ambiente serverless (Netlify Functions) só é possível escrever em os.tmpdir() (/tmp).
// Localmente isso também funciona normalmente.
const upload = multer({
  dest: os.tmpdir(),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = ['.docx', '.pdf', '.txt'].includes(path.extname(file.originalname).toLowerCase());
    cb(ok ? null : new Error('Formato não suportado. Envie .docx, .pdf ou .txt'), ok);
  }
});

function gerarCodigoSala() {
  return crypto.randomBytes(3).toString('hex').toUpperCase(); // 6 caracteres
}

function gerarToken() {
  return crypto.randomBytes(24).toString('hex');
}

async function criarTokenProfessora(professoraId) {
  const token = gerarToken();
  await query("INSERT INTO tokens (token, tipo, professora_id) VALUES ($1, 'professora', $2)", [token, professoraId]);
  return token;
}

// ---------- Conta da professora ----------

router.post('/registrar', async (req, res, next) => {
  try {
    const { nome, email, senha } = req.body;
    if (!nome || !email || !senha) return res.status(400).json({ erro: 'Preencha nome, email e senha.' });
    if (senha.length < 6) return res.status(400).json({ erro: 'A senha deve ter pelo menos 6 caracteres.' });

    const emailLimpo = email.toLowerCase().trim();
    const { rows: existentes } = await query('SELECT id FROM professoras WHERE email = $1', [emailLimpo]);
    if (existentes[0]) return res.status(409).json({ erro: 'Já existe uma conta com este email.' });

    const hash = bcrypt.hashSync(senha, 10);
    const { rows } = await query(
      'INSERT INTO professoras (nome, email, senha_hash) VALUES ($1, $2, $3) RETURNING id',
      [nome.trim(), emailLimpo, hash]
    );
    const id = rows[0].id;
    const token = await criarTokenProfessora(id);
    res.json({ id, nome: nome.trim(), email: emailLimpo, token });
  } catch (err) { next(err); }
});

router.post('/login', async (req, res, next) => {
  try {
    const { email, senha } = req.body;
    if (!email || !senha) return res.status(400).json({ erro: 'Preencha email e senha.' });

    const { rows } = await query('SELECT * FROM professoras WHERE email = $1', [email.toLowerCase().trim()]);
    const professora = rows[0];
    if (!professora || !bcrypt.compareSync(senha, professora.senha_hash)) {
      return res.status(401).json({ erro: 'Email ou senha incorretos.' });
    }

    const token = await criarTokenProfessora(professora.id);
    res.json({ id: professora.id, nome: professora.nome, email: professora.email, token });
  } catch (err) { next(err); }
});

router.post('/logout', async (req, res, next) => {
  try {
    const header = req.headers.authorization;
    if (header && header.startsWith('Bearer ')) {
      await query('DELETE FROM tokens WHERE token = $1', [header.slice(7).trim()]);
    }
    res.json({ ok: true });
  } catch (err) { next(err); }
});

router.get('/me', exigirProfessora, async (req, res, next) => {
  try {
    const { rows } = await query('SELECT id, nome, email FROM professoras WHERE id = $1', [req.professoraId]);
    if (!rows[0]) return res.status(401).json({ erro: 'Conta não encontrada.' });
    res.json(rows[0]);
  } catch (err) { next(err); }
});

// ---------- Salas ----------

router.get('/salas', exigirProfessora, async (req, res, next) => {
  try {
    const { rows } = await query(`
      SELECT s.id, s.nome, s.codigo, s.criado_em,
        (SELECT COUNT(*) FROM provas p WHERE p.sala_id = s.id)::int AS total_provas
      FROM salas s WHERE s.professora_id = $1 ORDER BY s.criado_em DESC
    `, [req.professoraId]);
    res.json(rows);
  } catch (err) { next(err); }
});

router.post('/salas', exigirProfessora, async (req, res, next) => {
  try {
    const { nome, senha } = req.body;
    if (!nome || !senha) return res.status(400).json({ erro: 'Informe o nome da sala e a senha de acesso.' });
    if (senha.length < 4) return res.status(400).json({ erro: 'A senha da sala deve ter pelo menos 4 caracteres.' });

    let codigo;
    for (let tentativas = 0; tentativas < 10; tentativas++) {
      codigo = gerarCodigoSala();
      const { rows } = await query('SELECT id FROM salas WHERE codigo = $1', [codigo]);
      if (!rows[0]) break;
    }

    const hash = bcrypt.hashSync(senha, 10);
    const { rows } = await query(
      'INSERT INTO salas (professora_id, nome, codigo, senha_hash) VALUES ($1, $2, $3, $4) RETURNING id',
      [req.professoraId, nome.trim(), codigo, hash]
    );
    res.json({ id: rows[0].id, nome: nome.trim(), codigo });
  } catch (err) { next(err); }
});

async function buscarSalaDaProfessora(salaId, professoraId) {
  const { rows } = await query('SELECT * FROM salas WHERE id = $1 AND professora_id = $2', [salaId, professoraId]);
  return rows[0] || null;
}

router.get('/salas/:id', exigirProfessora, async (req, res, next) => {
  try {
    const sala = await buscarSalaDaProfessora(req.params.id, req.professoraId);
    if (!sala) return res.status(404).json({ erro: 'Sala não encontrada.' });

    const { rows: provas } = await query(`
      SELECT id, titulo, ativa, duracao_minutos, criado_em,
        (SELECT COUNT(*) FROM questoes q WHERE q.prova_id = provas.id)::int AS total_questoes,
        (SELECT COUNT(*) FROM tentativas t WHERE t.prova_id = provas.id)::int AS total_tentativas
      FROM provas WHERE sala_id = $1 ORDER BY criado_em DESC
    `, [sala.id]);

    res.json({ id: sala.id, nome: sala.nome, codigo: sala.codigo, provas });
  } catch (err) { next(err); }
});

router.post('/salas/:id/redefinir-senha', exigirProfessora, async (req, res, next) => {
  try {
    const sala = await buscarSalaDaProfessora(req.params.id, req.professoraId);
    if (!sala) return res.status(404).json({ erro: 'Sala não encontrada.' });

    const { nova_senha } = req.body;
    const senha = (nova_senha && nova_senha.length >= 4) ? nova_senha : crypto.randomBytes(4).toString('hex');

    const hash = bcrypt.hashSync(senha, 10);
    await query('UPDATE salas SET senha_hash = $1 WHERE id = $2', [hash, sala.id]);
    res.json({ ok: true, nova_senha: senha });
  } catch (err) { next(err); }
});

router.delete('/salas/:id', exigirProfessora, async (req, res, next) => {
  try {
    const sala = await buscarSalaDaProfessora(req.params.id, req.professoraId);
    if (!sala) return res.status(404).json({ erro: 'Sala não encontrada.' });
    await query('DELETE FROM salas WHERE id = $1', [sala.id]);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

// ---------- Provas (upload de documento -> questionário) ----------

router.post('/salas/:id/provas', exigirProfessora, upload.single('arquivo'), async (req, res, next) => {
  try {
    const sala = await buscarSalaDaProfessora(req.params.id, req.professoraId);
    if (!sala) return res.status(404).json({ erro: 'Sala não encontrada.' });
    if (!req.file) return res.status(400).json({ erro: 'Envie um arquivo .docx, .pdf ou .txt com as questões.' });

    const titulo = (req.body.titulo || req.file.originalname).trim();
    const duracao = req.body.duracao_minutos ? parseInt(req.body.duracao_minutos, 10) : null;

    const questoes = await extrairQuestoes(req.file.path, req.file.mimetype, req.file.originalname);
    fs.unlink(req.file.path, () => {});

    if (!questoes.length) {
      return res.status(422).json({
        erro: 'Não foi possível identificar questões no documento. Confira o formato esperado (questões numeradas "1.", alternativas "a)", "b)"... e "Resposta: <letra>").'
      });
    }

    const provaId = await withTransaction(async (client) => {
      const { rows } = await client.query(
        'INSERT INTO provas (sala_id, titulo, arquivo_original, duracao_minutos) VALUES ($1, $2, $3, $4) RETURNING id',
        [sala.id, titulo, req.file.originalname, duracao]
      );
      const novoProvaId = rows[0].id;

      for (const q of questoes) {
        await client.query(
          'INSERT INTO questoes (prova_id, ordem, tipo, enunciado, opcoes, resposta_correta, pontos) VALUES ($1, $2, $3, $4, $5, $6, $7)',
          [novoProvaId, q.ordem, q.tipo, q.enunciado, q.opcoes ? JSON.stringify(q.opcoes) : null, q.respostaCorreta || null, q.pontos || 1]
        );
      }
      return novoProvaId;
    });

    res.json({
      id: provaId,
      titulo,
      total_questoes: questoes.length,
      questoes: questoes.map((q) => ({ ordem: q.ordem, tipo: q.tipo, enunciado: q.enunciado, opcoes: q.opcoes }))
    });
  } catch (err) {
    if (req.file) fs.unlink(req.file.path, () => {});
    if (err.message && err.message.includes('processar')) {
      return res.status(500).json({ erro: err.message });
    }
    console.error(err);
    res.status(500).json({ erro: 'Erro ao processar o documento: ' + err.message });
  }
});

async function buscarProvaDaProfessora(provaId, professoraId) {
  const { rows } = await query(`
    SELECT p.* FROM provas p JOIN salas s ON s.id = p.sala_id
    WHERE p.id = $1 AND s.professora_id = $2
  `, [provaId, professoraId]);
  return rows[0] || null;
}

router.patch('/provas/:id', exigirProfessora, async (req, res, next) => {
  try {
    const prova = await buscarProvaDaProfessora(req.params.id, req.professoraId);
    if (!prova) return res.status(404).json({ erro: 'Prova não encontrada.' });

    const { ativa, titulo, duracao_minutos } = req.body;
    await query(`
      UPDATE provas SET
        ativa = COALESCE($1, ativa),
        titulo = COALESCE($2, titulo),
        duracao_minutos = COALESCE($3, duracao_minutos)
      WHERE id = $4
    `, [
      ativa === undefined ? null : !!ativa,
      titulo || null,
      duracao_minutos === undefined ? null : duracao_minutos,
      prova.id
    ]);

    res.json({ ok: true });
  } catch (err) { next(err); }
});

router.delete('/provas/:id', exigirProfessora, async (req, res, next) => {
  try {
    const prova = await buscarProvaDaProfessora(req.params.id, req.professoraId);
    if (!prova) return res.status(404).json({ erro: 'Prova não encontrada.' });
    await query('DELETE FROM provas WHERE id = $1', [prova.id]);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

router.get('/provas/:id', exigirProfessora, async (req, res, next) => {
  try {
    const prova = await buscarProvaDaProfessora(req.params.id, req.professoraId);
    if (!prova) return res.status(404).json({ erro: 'Prova não encontrada.' });

    const { rows: questoesRaw } = await query('SELECT * FROM questoes WHERE prova_id = $1 ORDER BY ordem', [prova.id]);
    const questoes = questoesRaw.map((q) => ({ ...q, opcoes: q.opcoes ? JSON.parse(q.opcoes) : null }));

    res.json({ ...prova, questoes });
  } catch (err) { next(err); }
});

// ---------- Resultados e correção ----------

router.get('/provas/:id/resultados', exigirProfessora, async (req, res, next) => {
  try {
    const prova = await buscarProvaDaProfessora(req.params.id, req.professoraId);
    if (!prova) return res.status(404).json({ erro: 'Prova não encontrada.' });

    const { rows: questoesRaw } = await query('SELECT * FROM questoes WHERE prova_id = $1 ORDER BY ordem', [prova.id]);
    const questoes = questoesRaw.map((q) => ({ ...q, opcoes: q.opcoes ? JSON.parse(q.opcoes) : null }));
    const totalPontosPossiveis = questoes.reduce((acc, q) => acc + Number(q.pontos), 0);

    const { rows: tentativas } = await query('SELECT * FROM tentativas WHERE prova_id = $1 ORDER BY iniciada_em DESC', [prova.id]);

    const tentativasComRespostas = [];
    for (const t of tentativas) {
      const { rows: respostas } = await query('SELECT * FROM respostas WHERE tentativa_id = $1', [t.id]);
      const respostasPorQuestao = {};
      for (const r of respostas) respostasPorQuestao[r.questao_id] = r;

      tentativasComRespostas.push({
        id: t.id,
        aluno_nome: t.aluno_nome,
        status: t.status,
        iniciada_em: t.iniciada_em,
        finalizada_em: t.finalizada_em,
        nota_automatica: t.nota_automatica,
        nota_manual: t.nota_manual,
        nota_final: t.nota_final,
        total_pontos_possiveis: totalPontosPossiveis,
        respostas: questoes.map((q) => ({
          questao_id: q.id,
          ordem: q.ordem,
          tipo: q.tipo,
          enunciado: q.enunciado,
          opcoes: q.opcoes,
          resposta_correta: q.resposta_correta,
          pontos: q.pontos,
          resposta_aluno: respostasPorQuestao[q.id]?.resposta_texto ?? null,
          correta: respostasPorQuestao[q.id] ? respostasPorQuestao[q.id].correta : null,
          pontos_obtidos: respostasPorQuestao[q.id]?.pontos_obtidos ?? 0,
          resposta_id: respostasPorQuestao[q.id]?.id ?? null
        }))
      });
    }

    res.json({ prova: { id: prova.id, titulo: prova.titulo, total_pontos_possiveis: totalPontosPossiveis }, tentativas: tentativasComRespostas });
  } catch (err) { next(err); }
});

router.post('/respostas/:respostaId/pontuar', exigirProfessora, async (req, res, next) => {
  try {
    const { pontos } = req.body;
    if (pontos === undefined || isNaN(pontos)) return res.status(400).json({ erro: 'Informe a pontuação.' });

    const { rows } = await query(`
      SELECT r.* FROM respostas r
      JOIN tentativas t ON t.id = r.tentativa_id
      JOIN provas p ON p.id = t.prova_id
      JOIN salas s ON s.id = p.sala_id
      WHERE r.id = $1 AND s.professora_id = $2
    `, [req.params.respostaId, req.professoraId]);
    const resposta = rows[0];
    if (!resposta) return res.status(404).json({ erro: 'Resposta não encontrada.' });

    const { rows: questaoRows } = await query('SELECT * FROM questoes WHERE id = $1', [resposta.questao_id]);
    const questao = questaoRows[0];
    const pontosFinais = Math.max(0, Math.min(parseFloat(pontos), questao.pontos));

    await query('UPDATE respostas SET pontos_obtidos = $1, corrigida_manualmente = true WHERE id = $2', [pontosFinais, resposta.id]);
    await recalcularNotaTentativa(resposta.tentativa_id);

    res.json({ ok: true, pontos: pontosFinais });
  } catch (err) { next(err); }
});

module.exports = router;
