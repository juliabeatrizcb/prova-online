const express = require('express');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { query } = require('../db');
const { exigirAluno } = require('../middleware/auth');

const router = express.Router();

async function criarTokenAluno(salaId, nome) {
  const token = crypto.randomBytes(24).toString('hex');
  await query("INSERT INTO tokens (token, tipo, aluno_sala_id, aluno_nome) VALUES ($1, 'aluno', $2, $3)", [token, salaId, nome]);
  return token;
}

router.post('/entrar', async (req, res, next) => {
  try {
    const { codigo, senha, nome } = req.body;
    if (!codigo || !senha || !nome) {
      return res.status(400).json({ erro: 'Preencha o código da sala, a senha e seu nome.' });
    }

    const { rows } = await query('SELECT * FROM salas WHERE codigo = $1', [codigo.trim().toUpperCase()]);
    const sala = rows[0];
    if (!sala || !bcrypt.compareSync(senha, sala.senha_hash)) {
      return res.status(401).json({ erro: 'Código da sala ou senha incorretos.' });
    }

    const nomeLimpo = nome.trim();
    const token = await criarTokenAluno(sala.id, nomeLimpo);
    res.json({ sala: { id: sala.id, nome: sala.nome, codigo: sala.codigo }, aluno_nome: nomeLimpo, token });
  } catch (err) { next(err); }
});

router.post('/sair', async (req, res, next) => {
  try {
    const header = req.headers.authorization;
    if (header && header.startsWith('Bearer ')) {
      await query('DELETE FROM tokens WHERE token = $1', [header.slice(7).trim()]);
    }
    res.json({ ok: true });
  } catch (err) { next(err); }
});

router.get('/provas', exigirAluno, async (req, res, next) => {
  try {
    const { salaId, nome } = req.aluno;

    const { rows: provas } = await query(`
      SELECT id, titulo, duracao_minutos, ativa,
        (SELECT COUNT(*) FROM questoes q WHERE q.prova_id = provas.id)::int AS total_questoes
      FROM provas WHERE sala_id = $1 AND ativa = true ORDER BY criado_em DESC
    `, [salaId]);

    const comStatus = [];
    for (const p of provas) {
      const { rows: tentativaRows } = await query(
        'SELECT id, status, nota_final FROM tentativas WHERE prova_id = $1 AND aluno_nome = $2 ORDER BY iniciada_em DESC LIMIT 1',
        [p.id, nome]
      );
      comStatus.push({ ...p, minha_tentativa: tentativaRows[0] || null });
    }

    res.json(comStatus);
  } catch (err) { next(err); }
});

router.post('/provas/:id/iniciar', exigirAluno, async (req, res, next) => {
  try {
    const { salaId, nome } = req.aluno;
    const { rows: provaRows } = await query('SELECT * FROM provas WHERE id = $1 AND sala_id = $2 AND ativa = true', [req.params.id, salaId]);
    const prova = provaRows[0];
    if (!prova) return res.status(404).json({ erro: 'Prova não encontrada ou não está ativa.' });

    const { rows: tentativaExistente } = await query(
      'SELECT * FROM tentativas WHERE prova_id = $1 AND aluno_nome = $2 ORDER BY iniciada_em DESC LIMIT 1',
      [prova.id, nome]
    );
    let tentativa = tentativaExistente[0] || null;

    if (tentativa && tentativa.status !== 'em_andamento') {
      return res.status(409).json({ erro: 'Você já finalizou esta prova.', status: tentativa.status });
    }

    if (!tentativa) {
      const { rows } = await query('INSERT INTO tentativas (prova_id, aluno_nome) VALUES ($1, $2) RETURNING *', [prova.id, nome]);
      tentativa = rows[0];
    }

    const { rows: questoesRaw } = await query('SELECT * FROM questoes WHERE prova_id = $1 ORDER BY ordem', [prova.id]);
    const questoes = questoesRaw.map((q) => ({
      id: q.id,
      ordem: q.ordem,
      tipo: q.tipo,
      enunciado: q.enunciado,
      opcoes: q.opcoes ? JSON.parse(q.opcoes) : null
      // resposta_correta NUNCA é enviada ao aluno
    }));

    const { rows: respostasSalvas } = await query('SELECT questao_id, resposta_texto FROM respostas WHERE tentativa_id = $1', [tentativa.id]);
    const respostasPorQuestao = {};
    for (const r of respostasSalvas) respostasPorQuestao[r.questao_id] = r.resposta_texto;

    res.json({
      tentativa_id: tentativa.id,
      prova: { id: prova.id, titulo: prova.titulo, duracao_minutos: prova.duracao_minutos },
      iniciada_em: tentativa.iniciada_em,
      questoes,
      respostas_salvas: respostasPorQuestao
    });
  } catch (err) { next(err); }
});

async function buscarTentativaDoAluno(tentativaId, aluno) {
  const { rows } = await query('SELECT * FROM tentativas WHERE id = $1', [tentativaId]);
  const tentativa = rows[0];
  if (!tentativa) return null;
  const { rows: provaRows } = await query('SELECT * FROM provas WHERE id = $1', [tentativa.prova_id]);
  const prova = provaRows[0];
  if (!prova || prova.sala_id !== aluno.salaId || tentativa.aluno_nome !== aluno.nome) return null;
  return tentativa;
}

router.post('/tentativas/:id/responder', exigirAluno, async (req, res, next) => {
  try {
    const tentativa = await buscarTentativaDoAluno(req.params.id, req.aluno);
    if (!tentativa) return res.status(404).json({ erro: 'Tentativa não encontrada.' });
    if (tentativa.status !== 'em_andamento') return res.status(409).json({ erro: 'Esta prova já foi finalizada.' });

    const { questao_id, resposta } = req.body;
    const { rows: questaoRows } = await query('SELECT * FROM questoes WHERE id = $1 AND prova_id = $2', [questao_id, tentativa.prova_id]);
    const questao = questaoRows[0];
    if (!questao) return res.status(404).json({ erro: 'Questão não encontrada.' });

    let correta = null;
    let pontosObtidos = 0;
    if (questao.tipo === 'multipla') {
      const respostaLetra = (resposta || '').toString().trim().toLowerCase();
      correta = questao.resposta_correta ? respostaLetra === questao.resposta_correta : null;
      pontosObtidos = correta === true ? questao.pontos : 0;
    }

    await query(`
      INSERT INTO respostas (tentativa_id, questao_id, resposta_texto, correta, pontos_obtidos)
      VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (tentativa_id, questao_id) DO UPDATE SET
        resposta_texto = EXCLUDED.resposta_texto,
        correta = EXCLUDED.correta,
        pontos_obtidos = EXCLUDED.pontos_obtidos
    `, [tentativa.id, questao_id, resposta ?? '', correta, pontosObtidos]);

    res.json({ ok: true });
  } catch (err) { next(err); }
});

router.post('/tentativas/:id/finalizar', exigirAluno, async (req, res, next) => {
  try {
    const tentativa = await buscarTentativaDoAluno(req.params.id, req.aluno);
    if (!tentativa) return res.status(404).json({ erro: 'Tentativa não encontrada.' });
    if (tentativa.status !== 'em_andamento') return res.json({ ok: true, status: tentativa.status });

    const motivo = req.body.motivo === 'violacao' ? 'encerrada_violacao' : 'concluida';

    const { rows: respostas } = await query('SELECT pontos_obtidos FROM respostas WHERE tentativa_id = $1', [tentativa.id]);
    const notaAutomatica = respostas.reduce((acc, r) => acc + Number(r.pontos_obtidos || 0), 0);

    await query(`
      UPDATE tentativas SET status = $1, finalizada_em = now(), nota_automatica = $2, nota_final = $2
      WHERE id = $3
    `, [motivo, notaAutomatica, tentativa.id]);

    res.json({ ok: true, status: motivo });
  } catch (err) { next(err); }
});

router.get('/tentativas/:id', exigirAluno, async (req, res, next) => {
  try {
    const tentativa = await buscarTentativaDoAluno(req.params.id, req.aluno);
    if (!tentativa) return res.status(404).json({ erro: 'Tentativa não encontrada.' });
    res.json(tentativa);
  } catch (err) { next(err); }
});

module.exports = router;
