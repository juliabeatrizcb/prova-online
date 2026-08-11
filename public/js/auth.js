// Helpers de autenticação por token (localStorage), usados por todas as páginas
// do site. Substitui o antigo cookie de sessão — necessário porque o backend
// agora roda como função serverless no Netlify, sem sessão compartilhada.
(function () {
  const CHAVE_TOKEN_PROFESSORA = 'prova_online_professora_token';
  const CHAVE_TOKEN_ALUNO = 'prova_online_aluno_token';
  const CHAVE_DADOS_ALUNO = 'prova_online_aluno_dados';

  function getProfessoraToken() { return localStorage.getItem(CHAVE_TOKEN_PROFESSORA); }
  function setProfessoraToken(t) { localStorage.setItem(CHAVE_TOKEN_PROFESSORA, t); }
  function limparProfessoraToken() { localStorage.removeItem(CHAVE_TOKEN_PROFESSORA); }

  function getAlunoToken() { return localStorage.getItem(CHAVE_TOKEN_ALUNO); }
  function setAlunoToken(t) { localStorage.setItem(CHAVE_TOKEN_ALUNO, t); }
  function limparAlunoToken() {
    localStorage.removeItem(CHAVE_TOKEN_ALUNO);
    localStorage.removeItem(CHAVE_DADOS_ALUNO);
  }

  function getAlunoDados() {
    try { return JSON.parse(localStorage.getItem(CHAVE_DADOS_ALUNO) || 'null'); }
    catch (e) { return null; }
  }
  function setAlunoDados(dados) { localStorage.setItem(CHAVE_DADOS_ALUNO, JSON.stringify(dados)); }

  async function chamarApi(path, opts, token, aoDeslogar) {
    const headers = Object.assign({}, opts.headers || {});
    if (token) headers['Authorization'] = 'Bearer ' + token;

    let body = opts.body;
    const isFormData = (typeof FormData !== 'undefined') && body instanceof FormData;
    if (body && !isFormData && typeof body !== 'string') {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(body);
    }

    const resp = await fetch(path, Object.assign({}, opts, { headers, body }));

    let dados = null;
    try { dados = await resp.json(); } catch (e) { /* sem corpo */ }

    if (resp.status === 401 && aoDeslogar) aoDeslogar();

    if (!resp.ok) {
      throw new Error((dados && dados.erro) || `Erro ${resp.status} ao comunicar com o servidor.`);
    }
    return dados;
  }

  function fetchProfessora(path, opts = {}) {
    return chamarApi(path, opts, getProfessoraToken(), () => {
      limparProfessoraToken();
      if (!location.pathname.includes('/professora/login.html')) {
        location.href = '/professora/login.html';
      }
    });
  }

  function fetchAluno(path, opts = {}) {
    return chamarApi(path, opts, getAlunoToken(), () => {
      limparAlunoToken();
      if (!location.pathname.includes('/aluno/entrar.html')) {
        location.href = '/aluno/entrar.html';
      }
    });
  }

  window.ProvaAuth = {
    getProfessoraToken, setProfessoraToken, limparProfessoraToken,
    getAlunoToken, setAlunoToken, limparAlunoToken,
    getAlunoDados, setAlunoDados,
    fetchProfessora, fetchAluno
  };
})();
