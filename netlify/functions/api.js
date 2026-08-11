// Ponto de entrada usado pelo Netlify (função serverless). Empacota o mesmo
// app Express usado localmente (../../app.js) para rodar como AWS Lambda.
const serverless = require('serverless-http');
const app = require('../../app');

const FUNCTION_PREFIX = '/.netlify/functions/api';

const handlerExpress = serverless(app, {
  // Necessário para o upload de arquivos (multipart/form-data) chegar
  // corretamente como binário até o multer.
  binary: ['multipart/form-data']
});

// O comportamento exato de "event.path" varia conforme a versão/runtime do
// Netlify Functions (às vezes vem com o prefixo da função, às vezes já vem
// só com o caminho relativo). Normalizamos aqui para funcionar nos dois casos,
// já que o app Express espera receber caminhos como "/api/..." ou "/health".
function tirarPrefixo(caminho) {
  if (typeof caminho === 'string' && caminho.startsWith(FUNCTION_PREFIX)) {
    return caminho.slice(FUNCTION_PREFIX.length) || '/';
  }
  return caminho;
}

exports.handler = async (event, context) => {
  if (event) {
    if (event.path) event.path = tirarPrefixo(event.path);
    if (event.rawPath) event.rawPath = tirarPrefixo(event.rawPath);
  }
  return handlerExpress(event, context);
};
