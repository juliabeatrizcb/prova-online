const fs = require('fs');
const path = require('path');
const mammoth = require('mammoth');
const pdfParse = require('pdf-parse');

/**
 * Formato esperado no documento (docx, pdf ou txt):
 *
 * 1. Qual é a capital da França?
 * a) Londres
 * b) Paris
 * c) Roma
 * d) Berlim
 * Resposta: b
 *
 * 2. [Dissertativa] Explique o conceito de fotossíntese.
 * Pontos: 3
 *
 * 3. Quanto é 2 + 2?
 * a) 3
 * b) 4
 * Resposta: b
 *
 * 4. [Dissertativa] Explique as causas da Primeira Guerra Mundial.
 * Pontos: 3
 *
 * Regras:
 * - Cada questão começa com um número seguido de ponto ou parêntese (ex: "1." ou "1)")
 * - Alternativas começam com letra minúscula seguida de ")" (ex: "a)", "b)"...)
 * - A linha "Resposta: <letra>" indica a alternativa correta (múltipla escolha)
 * - Se a questão tiver a marca [Dissertativa] ou (Dissertativa) no início do enunciado,
 *   ou não tiver alternativas, ela é tratada como dissertativa
 * - Opcionalmente, a linha "Pontos: <número>" define quantos pontos vale a questão
 *   (padrão: 1 ponto por questão se não informado)
 */

async function extrairTextoDoArquivo(filePath, mimetype, originalname) {
  const ext = path.extname(originalname || '').toLowerCase();

  if (ext === '.docx' || mimetype === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
    const buffer = fs.readFileSync(filePath);
    const result = await mammoth.extractRawText({ buffer });
    return result.value;
  }

  if (ext === '.pdf' || mimetype === 'application/pdf') {
    const buffer = fs.readFileSync(filePath);
    const result = await pdfParse(buffer);
    return result.text;
  }

  // txt ou qualquer outro texto simples
  return fs.readFileSync(filePath, 'utf8');
}

function normalizarLinha(linha) {
  return linha.replace(/\r/g, '').trimEnd();
}

function parseQuestoesDeTexto(texto) {
  const linhasBrutas = texto.split('\n').map(normalizarLinha);
  const linhas = linhasBrutas;

  const questaoRegex = /^\s*(\d+)[\.\)]\s+(.*)$/;
  const opcaoRegex = /^\s*([a-eA-E])[\)\.]\s+(.*)$/;
  const respostaRegex = /^\s*resposta\s*:\s*([a-eA-E])\s*$/i;
  const pontosRegex = /^\s*pontos?\s*:\s*([\d]+(?:[.,]\d+)?)\s*$/i;
  const dissertativaMarcaRegex = /^\s*[\[\(]\s*dissertativa\s*[\]\)]\s*/i;

  const blocos = [];
  let atual = null;

  for (const linhaOriginal of linhas) {
    const linha = linhaOriginal;
    const matchQuestao = linha.match(questaoRegex);

    if (matchQuestao) {
      if (atual) blocos.push(atual);
      atual = {
        numero: parseInt(matchQuestao[1], 10),
        enunciadoLinhas: [matchQuestao[2]],
        opcoes: [],
        respostaCorreta: null,
        pontos: null
      };
      continue;
    }

    if (!atual) continue; // ignora texto antes da primeira questão numerada

    const matchOpcao = linha.match(opcaoRegex);
    if (matchOpcao) {
      atual.opcoes.push({ letra: matchOpcao[1].toLowerCase(), texto: matchOpcao[2].trim() });
      continue;
    }

    const matchResposta = linha.match(respostaRegex);
    if (matchResposta) {
      atual.respostaCorreta = matchResposta[1].toLowerCase();
      continue;
    }

    const matchPontos = linha.match(pontosRegex);
    if (matchPontos) {
      atual.pontos = parseFloat(matchPontos[1].replace(',', '.'));
      continue;
    }

    if (linha.trim() === '') continue; // linha em branco entre blocos

    if (atual.opcoes.length === 0 && atual.respostaCorreta === null) {
      atual.enunciadoLinhas.push(linha);
    }
  }
  if (atual) blocos.push(atual);

  const questoes = blocos
    .sort((a, b) => a.numero - b.numero)
    .map((bloco, idx) => {
      let enunciado = bloco.enunciadoLinhas.join(' ').replace(/\s+/g, ' ').trim();
      let forcarDissertativa = false;

      if (dissertativaMarcaRegex.test(enunciado)) {
        forcarDissertativa = true;
        enunciado = enunciado.replace(dissertativaMarcaRegex, '').trim();
      }

      const ehMultipla = !forcarDissertativa && bloco.opcoes.length >= 2;
      const pontos = bloco.pontos && bloco.pontos > 0 ? bloco.pontos : 1;

      if (ehMultipla) {
        return {
          ordem: idx + 1,
          tipo: 'multipla',
          enunciado,
          opcoes: bloco.opcoes,
          respostaCorreta: bloco.respostaCorreta,
          pontos
        };
      }

      return {
        ordem: idx + 1,
        tipo: 'dissertativa',
        enunciado,
        opcoes: null,
        respostaCorreta: null,
        pontos
      };
    })
    .filter(q => q.enunciado && q.enunciado.length > 0);

  return questoes;
}

async function extrairQuestoes(filePath, mimetype, originalname) {
  const texto = await extrairTextoDoArquivo(filePath, mimetype, originalname);
  const questoes = parseQuestoesDeTexto(texto);
  return questoes;
}

module.exports = { extrairQuestoes, parseQuestoesDeTexto };
